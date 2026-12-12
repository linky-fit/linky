import * as C from "@cashu/cashu-ts";
import { Effect, Layer, Struct } from "effect";
import { TestClock } from "effect/testing";
import * as D from "../domain";
import { EnvelopeMeltDraft, Melt } from "../melt/Melt";
import * as P from "../ports";
import * as H from "../testing/harness";
import * as E from "./Envelope";

const mint = D.MintUrl.make("https://mint.example");
const key = D.EnvelopeKey.make("recurring:order-1:0");
const ref = new E.EnvelopeRef({ mint, key });
const seed = D.Bip39Seed.make(new Uint8Array(64).fill(3));
const invoice = D.Bolt11Invoice.make("lnbc1envelope");
const mintKeys = C.createNewMintKeys(8, undefined, { versionByte: 0 });
const keyset = new C.Keyset(mintKeys.keysetId, "sat", true);
keyset.keys = C.serializeMintKeys(mintKeys.pubKeys);
const mkMint = () => {
  const sigs = new Map<string, C.SerializedBlindedSignature>();
  const spent = new Set<string>();
  const pending = new Set<string>();
  const quote: { state: C.MeltQuoteState } = { state: "PENDING" };
  const sign = (o: C.OutputDataLike) => {
    const amount = o.blindedMessage.amount.toNumber();
    const priv = mintKeys.privKeys[amount];
    if (!priv) throw new Error(`no key ${amount}`);
    const C_ = C.createBlindSignature(
      C.pointFromHex(o.blindedMessage.B_),
      priv,
      mintKeys.keysetId,
    ).C_.toHex(true);
    const sig: C.SerializedBlindedSignature = {
      id: mintKeys.keysetId,
      amount: C.Amount.from(amount),
      C_,
    };
    sigs.set(o.blindedMessage.B_, sig);
    return o.toProof(sig, keyset);
  };
  const spend = (ps: ReadonlyArray<C.ProofLike>) => {
    if (ps.some((p) => spent.has(p.secret)))
      throw new C.MintOperationError(11001, "spent");
    ps.forEach((p) => spent.add(p.secret));
  };
  return { sigs, spent, pending, quote, sign, spend };
};
const qRes = (
  amount: number,
  state: C.MeltQuoteState,
  request: string = invoice,
) =>
  H.meltQuoteRes({
    quote: `quote-${request}`,
    amount: C.Amount.from(amount),
    state,
    expiry: Math.floor(Date.now() / 1000) + 600,
    request,
    fee_reserve: C.Amount.from(2),
  });
type DevOpts = {
  name?: string;
  blind?: boolean;
  meltState?: C.MeltQuoteState | "lost";
  quoteAmt?: number;
  loseSwap?: boolean;
};
const mkDev = (fm: ReturnType<typeof mkMint>, a: DevOpts = {}) => {
  const name = a.name ?? "a";
  const calls = { swaps: 0, restores: 0 };
  const net = { online: true };
  let blind = a.blind === true;
  const wallet = H.fakeWallet({
    keysetId: mintKeys.keysetId,
    keyChain: { getKeysets: () => [], ensureKeysetKeys: async () => keyset },
    checkProofsStates: H.answerProofStates((s) =>
      fm.spent.has(s) ? "SPENT" : fm.pending.has(s) ? "PENDING" : "UNSPENT",
    ),
    send: async (amount, ps, _c, out) => {
      calls.swaps += 1;
      const fixed = out?.send.type === "custom" ? out.send.data : [];
      fm.spend(ps);
      if (fixed.some((o) => fm.sigs.has(o.blindedMessage.B_))) {
        ps.forEach((p) => fm.spent.delete(p.secret));
        blind = false;
        throw new C.MintOperationError(11003, "outputs already signed");
      }
      const v = Number(amount);
      const chg = ps.reduce((s, p) => s + Number(p.amount), 0) - v;
      const res = {
        send: fixed.length
          ? fixed.map(fm.sign)
          : [H.proof(v, `${name}-m-${calls.swaps}`)],
        keep: chg > 0 ? [H.proof(chg, `${name}-c-${calls.swaps}`)] : [],
      };
      if (a.loseSwap && calls.swaps === 1) {
        net.online = false;
        throw new TypeError("network down");
      }
      return res;
    },
    mint: {
      webSocketConnection: undefined,
      disconnectWebSocket: () => undefined,
      restore: async ({ outputs }) => {
        calls.restores += 1;
        if (!net.online) throw new TypeError("network down");
        const signed = blind
          ? []
          : outputs.flatMap((o) => {
              const sig = fm.sigs.get(o.B_);
              return sig ? [{ o, sig }] : [];
            });
        return {
          outputs: signed.map((e) => e.o),
          signatures: signed.map((e) => e.sig),
        };
      },
    },
    ...H.fakeReceiveSwap(async (_t, c) => [H.proof(15, `${name}-rel-${c}`)], 1),
    createMeltQuoteBolt11: async (req) => qRes(a.quoteAmt ?? 8, "UNPAID", req),
    checkMeltQuoteBolt11: async () => qRes(a.quoteAmt ?? 8, fm.quote.state),
    meltProofsBolt11: async (q, ps) => {
      const st = a.meltState ?? "PAID";
      if (st === "lost") throw new TypeError("network down");
      if (st === "PAID") fm.spend(ps);
      return {
        quote: qRes(a.quoteAmt ?? 8, st, q.request),
        change: [],
        outputData: [],
      };
    },
  });
  const r = H.makeRunner(
    Layer.mergeAll(
      E.Envelope.layerWithoutDependencies,
      Melt.layerWithoutDependencies,
    ),
    {
      wallets: { [mint]: wallet },
      seed,
    },
  );
  const env = <A, E>(fn: (e: E.Envelope["Service"]) => Effect.Effect<A, E>) =>
    r.run(Effect.flatMap(E.Envelope, fn));
  const openD = (amt: number) =>
    new E.EnvelopeOpenDraft({ mint, key, amount: D.Amount.make(amt) });
  return {
    ...r,
    calls,
    fund: (sats = 32) => r.seed(mint, [H.proof(sats, `${name}-src`)]),
    open: (amt: number) => env((e) => e.open(openD(amt))),
    openErr: (amt: number) =>
      r.runErr(Effect.flatMap(E.Envelope, (e) => e.open(openD(amt)))),
    state: () => env((e) => e.state(ref)),
    send: () => env((e) => e.send(ref)),
    sendRes: () => r.runRes(Effect.flatMap(E.Envelope, (e) => e.send(ref))),
    release: () => env((e) => e.release(ref)),
    melt: (payee: D.Bolt11Invoice = invoice) =>
      r.runRes(
        Effect.flatMap(Melt, (m) =>
          m.meltEnvelope(new EnvelopeMeltDraft({ mint, key, invoice: payee })),
        ),
      ),
    resume: () => r.run(Effect.flatMap(Melt, (m) => m.resumePending)),
    setPs: (ps: ReadonlyArray<P.StoredProof>, state: P.ProofState) =>
      Effect.runPromise(
        r.storage.proofs.write({
          update: ps.map((p) => ({ id: p.id, patch: { state } })),
        }),
      ),
    syncIn: async (s: {
      operations?: ReadonlyArray<P.NewOperation>;
      proofs?: ReadonlyArray<P.StoredProof>;
    }) => {
      for (const o of s.operations ?? [])
        await Effect.runPromise(r.storage.operations.insert(o));
      await Effect.runPromise(
        r.storage.proofs.write({
          insert: (s.proofs ?? []).map(
            (p) => new P.NewProof(Struct.omit(p, ["id", "createdAt"])),
          ),
        }),
      );
    },
    reconnect: () => {
      net.online = true;
    },
  };
};
const openDev = async (amt: number, opts: DevOpts = {}, fm = mkMint()) => {
  const d = mkDev(fm, opts);
  await d.fund();
  const opened = await d.open(amt);
  return { d, fm, opened };
};
const asNew = (op: P.StoredOperation) =>
  new P.NewOperation(Struct.omit(op, ["id"]));
const envOp = <O extends { readonly kind: string }>(ops: ReadonlyArray<O>) =>
  ops.find((o) => o.kind === "envelope");

describe("Envelope", () => {
  it("derives deterministic key-only blinded outputs independent of keyset/amount", () => {
    const s = new Uint8Array(64).fill(7);
    const b = (os: ReadonlyArray<{ blindedMessage: { B_: string } }>) =>
      os.map((o) => o.blindedMessage.B_);
    const funded = b(E.envelopeOutputs(s, key, 13, "00aa"));
    expect(b(E.envelopeOutputs(s, key, 2, "00bb"))[0]).toBe(funded[0]);
    const probed = b(E.envelopeProbeOutputs(s, key, "00cc"));
    expect(probed).toHaveLength(E.ENVELOPE_SLOTS);
    expect(probed.slice(0, 3)).toEqual(funded);
    expect(
      new TextDecoder().decode(E.envelopeOutputs(s, key, 1, "00aa")[0]?.secret),
    ).toBe(E.firstEnvelopeSecret(s, key));
    const otherKey = D.EnvelopeKey.make("recurring:order-1:1");
    expect(b(E.envelopeOutputs(s, otherKey, 1, "00aa"))[0]).not.toBe(funded[0]);
    expect(
      b(E.envelopeOutputs(new Uint8Array(64).fill(8), key, 1, "00aa"))[0],
    ).not.toBe(funded[0]);
  });
  it("open funds, adopts across devices/races/lost-swaps, and rejects EnvelopeBusy", async () => {
    const { d: d1, opened: o1 } = await openDev(10);
    expect(o1).toMatchObject({ outcome: "created", amount: 10 });
    const ps1 = await d1.proofs();
    expect(
      H.proofsIn(ps1, "held").map((p) => [p.amount, p.operationId]),
    ).toEqual([
      [2, o1.operationId],
      [8, o1.operationId],
    ]);
    expect(H.amountIn(ps1, "available")).toBe(22);
    expect(H.stateOf(ps1, "a-src")).toBe("spent");
    const { fm: fm2, opened: created } = await openDev(10);
    const b2 = mkDev(fm2, { name: "b" });
    await b2.fund();
    expect(await b2.open(12)).toEqual({ ...created, outcome: "adopted" });
    expect(b2.calls.swaps).toBe(0);
    expect(H.amountIn(await b2.proofs(), "available")).toBe(32);
    const { fm: fm3 } = await openDev(10);
    const b3 = mkDev(fm3, { name: "b", blind: true });
    await b3.fund();
    expect((await b3.open(10)).outcome).toBe("adopted");
    expect(H.stateOf(await b3.proofs(), "b-src")).toBe("available");
    const d4 = mkDev(mkMint(), { loseSwap: true });
    await d4.fund();
    expect((await d4.openErr(10))._tag).toBe("MintUnreachable");
    d4.reconnect();
    expect(await d4.open(10)).toMatchObject({ outcome: "adopted", amount: 10 });
    expect(d4.calls.swaps).toBe(1);
    const d5 = mkDev(mkMint());
    await d5.fund();
    const busy = await d5.run(
      Effect.gen(function* () {
        yield* Effect.forkChild(
          E.withEnvelopeLease(yield* P.KeyValueStore, ref)(Effect.never),
        );
        const open = Effect.flatMap(E.Envelope, (e) =>
          e.open(
            new E.EnvelopeOpenDraft({ mint, key, amount: D.Amount.make(10) }),
          ),
        );
        return yield* H.runOnTestClock(Effect.flip(open), "5 seconds");
      }).pipe(Effect.provide(TestClock.layer())),
    );
    expect(busy).toMatchObject({ _tag: "EnvelopeBusy", mint, key });
  });
  it("state, send, and release handle pending/mixed, multi-device send, sync reconciliation, and send-vs-release races", async () => {
    const { d: d1, fm: fm1 } = await openDev(10);
    const [two] = H.proofsIn(await d1.proofs(), "held");
    assert(two !== undefined);
    fm1.pending.add(two.secret);
    expect((await d1.state()).status).toBe("pending");
    fm1.pending.clear();
    fm1.spent.add(two.secret);
    expect((await d1.state()).status).toBe("mixed");
    expect(envOp(await d1.ops())?.status).toBe("pending");
    const { d: a2, fm: fm2 } = await openDev(10);
    const b2 = mkDev(fm2, { name: "b" });
    await b2.open(10);
    const tok = await a2.send();
    expect([await b2.send(), await a2.send()]).toEqual([tok, tok]);
    const { d: d3 } = await openDev(10);
    const [p3] = H.proofsIn(await d3.proofs(), "held");
    assert(p3 !== undefined);
    await d3.setPs([p3], "handedOut");
    await d3.send();
    expect(H.amountIn(await d3.proofs(), "handedOut")).toBe(10);
    const { d: d4 } = await openDev(16);
    expect(await d4.release()).toMatchObject({ amount: 15 });
    expect(H.amountIn(await d4.proofs(), "available")).toBe(31);
    const { d: d5, fm: fm5 } = await openDev(16);
    const [sent, rel] = await Promise.all([d5.sendRes(), d5.release()]);
    expect(rel.amount === 0).toBe(sent._tag === "Success");
    expect(
      H.proofsIn(await d5.proofs(), "handedOut").some((p) =>
        fm5.spent.has(p.secret),
      ),
    ).toBe(false);
    const { d: a6, fm: fm6 } = await openDev(10);
    const pendOps = await a6.ops();
    await a6.send();
    const [hTwo] = H.proofsIn(await a6.proofs(), "handedOut");
    assert(hTwo !== undefined);
    const b6 = mkDev(fm6, { name: "b" });
    await b6.syncIn({
      operations: pendOps.filter((o) => o.kind === "envelope").map(asNew),
      proofs: [hTwo],
    });
    await b6.open(10);
    expect(H.stateOf(await b6.proofs(), hTwo.secret)).toBe("handedOut");
    expect(await b6.release()).toMatchObject({ amount: 0 });
  });
  it("meltEnvelope pays from envelope, returns on failure/mismatch/unsynced-resume/race, and marks late synced inputs spent", async () => {
    const { d: d1 } = await openDev(8);
    const paid = await d1.melt();
    assert(paid._tag === "Success");
    expect(paid.success).toMatchObject({ paidAmount: 8, feePaid: 2 });
    expect(H.amountIn(await d1.proofs(), "available")).toBe(22);
    expect(envOp(await d1.ops())?.status).toBe("done");
    const { d: d2, opened: op2 } = await openDev(8, { meltState: "UNPAID" });
    assert((await d2.melt())._tag === "Failure");
    expect(
      H.proofsIn(await d2.proofs(), "held").map((p) => p.operationId),
    ).toEqual([op2.operationId]);
    const { d: d3 } = await openDev(8, { quoteAmt: 9 });
    const before3 = await d3.proofs();
    assert((await d3.melt())._tag === "Failure");
    expect(await d3.proofs()).toEqual(before3);
    const {
      d: a4,
      fm: fm4,
      opened: op4,
    } = await openDev(8, { meltState: "lost" });
    assert((await a4.melt())._tag === "Failure");
    const m4 = (await a4.ops()).find((o) => o.kind === "melt");
    assert(m4 !== undefined);
    expect(P.operationKeyOf(m4)).toBe(
      P.operationKeyOf({ ...m4, tokenText: null }),
    );
    const b4 = mkDev(fm4, { name: "b" });
    await b4.syncIn({
      operations: [
        new P.NewOperation({
          ...asNew(m4),
          createdAt: D.UnixSeconds.make(m4.createdAt - 600),
        }),
      ],
      proofs: (await a4.proofs()).filter((p) => p.operationId === m4.id),
    });
    fm4.quote.state = "UNPAID";
    expect((await b4.resume()).map((r) => r.status)).toEqual(["unpaid"]);
    expect(envOp(await b4.ops())).toMatchObject({
      id: op4.operationId,
      status: "pending",
    });
    const after4 = await b4.proofs();
    expect(H.amountIn(after4, "held")).toBe(8);
    expect(H.amountIn(after4, "available")).toBe(2);
    const { d: a5, fm: fm5 } = await openDev(8);
    const held5 = H.proofsIn(await a5.proofs(), "held");
    await a5.melt();
    const m5 = (await a5.ops()).find((o) => o.kind === "melt");
    assert(m5 !== undefined);
    const b5 = mkDev(fm5, { name: "b" });
    await b5.syncIn({ operations: [asNew(m5)] });
    await b5.syncIn({
      proofs: held5.map((p) => ({ ...p, operationId: m5.id })),
    });
    await b5.resume();
    expect(H.amountIn(await b5.proofs(), "spent")).toBe(8);
    const { d: win, fm: fm6 } = await openDev(8);
    const { d: lose } = await openDev(8, { name: "b" }, fm6);
    assert((await win.melt())._tag === "Success");
    const rej = await lose.melt(D.Bolt11Invoice.make("lnbc1other"));
    assert(rej._tag === "Failure");
    expect(rej.failure).toMatchObject({ _tag: "MintRejected", code: 11001 });
    expect((await lose.state()).status).toBe("spent");
    expect(H.amountIn(await lose.proofs(), "held")).toBe(0);
  });
});
