import * as C from "@cashu/cashu-ts";
import { Deferred, Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";
import * as D from "../domain";
import type { LoadedWallet } from "../mint/Mints";
import * as P from "../ports";
import * as H from "../testing/harness";
import * as M from "./Melt";

const mint = D.MintUrl.make("https://mint.example");
const cKey = H.counterKeyOf(mint);
const invoice = D.Bolt11Invoice.make("lnbc1fakeinvoice");
const draft = new M.MeltDraft({ mint, invoice });
const psA = [H.proof(4, "a1"), H.proof(2, "a2")];
const psB = [H.proof(8, "b1")];
const LEGACY = "linkshu.pendingMelt.";
const chg1 = [H.proof(1, "chg")];
const qRes = (over?: Partial<C.MeltQuoteBolt11Response>) =>
  H.meltQuoteRes({
    quote: "quote-1",
    amount: C.Amount.from(10),
    fee_reserve: C.Amount.from(2),
    expiry: Math.floor(Date.now() / 1000) + 600,
    request: invoice,
    ...over,
  });
const mRes = (
  state: C.MeltQuoteState,
  change: C.Proof[] = [],
): C.MeltProofsResponse<C.MeltQuoteBolt11Response> => ({
  quote: qRes({ state, payment_preimage: state === "PAID" ? "00" : null }),
  change,
  outputData: [],
});
const sw13 = (): C.SendResponse => ({
  keep: [H.proof(1, "k1")],
  send: [H.proof(8, "m1"), H.proof(4, "m2"), H.proof(1, "m3")],
});
const onlyMelt = (ops: ReadonlyArray<P.StoredOperation>) => {
  const ms = ops.filter((o) => o.kind === "melt");
  expect(ms).toHaveLength(1);
  assert(ms[0] !== undefined);
  return ms[0];
};
const mk = (
  a: {
    keysets?: C.Keyset[];
    selectProofsToSend?: LoadedWallet["selectProofsToSend"] | undefined;
    quote?: Partial<C.MeltQuoteBolt11Response>;
    send?: () => Promise<C.SendResponse>;
    melt?:
      | C.MeltQuoteState
      | ((c: {
          quoteId: string;
          secrets: string[];
          counter: number;
        }) => Promise<C.MeltProofsResponse<C.MeltQuoteBolt11Response>>);
    check?:
      | C.MeltQuoteState
      | Partial<C.MeltQuoteBolt11Response>
      | (() => Promise<C.MeltQuoteBolt11Response>);
    restore?:
      | C.Proof[]
      | { proofs: C.Proof[]; lastCounterWithSignature?: number };
    storage?: H.Storage;
  } = {},
) => {
  const sendCalls: Array<{ amount: number; secrets: string[] }> = [];
  const meltCalls: Array<{
    quoteId: string;
    secrets: string[];
    counter: number;
  }> = [];
  const checkCalls: string[] = [];
  const quoteCalls: Array<{ invoice: string; amountMsat: unknown }> = [];
  const wallet = H.fakeWallet({
    keyChain: H.fakeKeyChain(a.keysets ?? []),
    selectProofsToSend:
      a.selectProofsToSend ??
      ((ps) => ({
        keep: [],
        send: ps.map((e) =>
          H.proof(C.Amount.from(e.amount).toNumber(), e.secret),
        ),
      })),
    checkProofsStates: H.answerProofStates(),
    send: (amt, ps) => {
      sendCalls.push({
        amount: typeof amt === "number" ? amt : -1,
        secrets: ps.map((e) => e.secret),
      });
      return a.send ? a.send() : Promise.resolve(sw13());
    },
    restore: () =>
      a.restore
        ? Promise.resolve(
            Array.isArray(a.restore) ? { proofs: a.restore } : a.restore,
          )
        : Promise.reject(new Error("no restore")),
    createMeltQuoteBolt11: async (inv, amountMsat) => (
      quoteCalls.push({ invoice: inv, amountMsat }),
      qRes(a.quote)
    ),
    checkMeltQuoteBolt11: (q) => {
      checkCalls.push(typeof q === "string" ? q : q.quote);
      const c = a.check;
      return typeof c === "function"
        ? c()
        : typeof c === "string"
          ? Promise.resolve(qRes({ state: c }))
          : c
            ? Promise.resolve(qRes(c))
            : Promise.reject(new Error("no check"));
    },
    meltProofsBolt11: (mq, ps, _c, out) => {
      const c = {
        quoteId: mq.quote,
        secrets: ps.map((e) => e.secret),
        counter: out?.type === "deterministic" ? out.counter : -1,
      };
      meltCalls.push(c);
      return typeof a.melt === "function"
        ? a.melt(c)
        : a.melt
          ? Promise.resolve(mRes(a.melt))
          : Promise.reject(new Error("no melt"));
    },
  });
  const r = H.makeSvcRunner(M.Melt, M.Melt.layerWithoutDependencies, {
    wallet,
    storage: a.storage,
  });
  const go = async (seeds = [psA, psB], d = draft) => {
    for (const ps of seeds) await r.seed(mint, ps);
    return {
      receipt: await r.callRes((m) => m.melt(d)),
      proofs: await r.proofs(),
      ops: await r.ops(),
      counter: await r.kvGet(cKey),
    };
  };
  const goOk = async (seeds = [psA, psB], d = draft) => {
    const out = await go(seeds, d);
    assert(out.receipt._tag === "Success");
    return { ...out, ok: out.receipt.success };
  };
  const goErr = async (seeds = [psA, psB], d = draft) => {
    const out = await go(seeds, d);
    assert(out.receipt._tag === "Failure");
    return { ...out, err: out.receipt.failure };
  };
  return {
    ...r,
    sendCalls,
    meltCalls,
    checkCalls,
    quoteCalls,
    go,
    goOk,
    goErr,
    quote: (d: M.MeltDraft) => r.call((m) => m.quote(d)),
    quoteErr: (d: M.MeltDraft) => r.callErr((m) => m.quote(d)),
    meltErr: (d: M.MeltDraft) => r.callErr((m) => m.melt(d)),
    resume: () => r.call((m) => m.resumePending),
  };
};
const interrupt = async (storage: H.Storage) => {
  const { err } = await mk({
    melt: H.failNet,
    check: H.failNet,
    storage,
  }).goErr();
  expect(err._tag).toBe("PaymentPending");
};

describe("Melt", () => {
  it("computes NUT-08 blankOutputCount, quotes amountless invoices, and executes happy-path melt", async () => {
    expect([0, -3, 1, 2, 3, 4, 5, 1000].map(M.blankOutputCount)).toEqual([
      0, 0, 1, 1, 2, 2, 3, 10,
    ]);
    const amountless = new M.MeltDraft({
      mint,
      invoice,
      amount: D.Amount.make(10),
    });
    const hq = mk();
    expect((await hq.quote(amountless)).amount).toBe(10);
    expect(hq.quoteCalls).toEqual([{ invoice, amountMsat: 10_000 }]);
    const badQ = await mk({ quote: { amount: C.Amount.from(11) } }).quoteErr(
      amountless,
    );
    expect(badQ).toMatchObject({ _tag: "MintRejected", mint });
    const s = H.freshStorage();
    const h = mk({
      storage: s,
      melt: async () => {
        const ops = await Effect.runPromise(s.operations.loadAll);
        expect(onlyMelt(ops)).toMatchObject({
          status: "pending",
          quoteId: "quote-1",
          amount: 10,
          feeReserve: 2,
          inputsTotal: 13,
          counter: 66,
        });
        const held = H.proofsIn(await Effect.runPromise(s.proofs.all), "held");
        expect(H.secretsOf(held)).toEqual(["m1", "m2", "m3"]);
        return mRes("PAID", chg1);
      },
    });
    const r = await h.goOk();
    expect(r.ok).toMatchObject({
      paidAmount: 10,
      feeReserve: 2,
      feePaid: 2,
      changeAmount: 1,
    });
    expect(onlyMelt(r.ops).status).toBe("paid");
    expect(r.counter).toBe("68");
    expect(h.meltCalls).toEqual([
      { quoteId: "quote-1", secrets: ["m1", "m2", "m3"], counter: 66 },
    ]);
    expect(H.secretsOf(H.proofsIn(r.proofs, "available"))).toEqual([
      "chg",
      "k1",
    ]);
    const ser = JSON.stringify(h.events);
    expect(ser).not.toContain("cashu");
    expect(ser).not.toContain("lnbc");
  });
  it("handles pre-flight failures, busy counter lock, spent change, collisions, rejections, and grace window", async () => {
    const low = await mk().goErr([psB]);
    expect(low.err).toMatchObject({
      _tag: "InsufficientFunds",
      required: 12,
      available: 8,
    });
    expect((await mk({ quote: { expiry: 1000 } }).goErr()).err._tag).toBe(
      "QuoteExpired",
    );
    const sBusy = H.freshStorage();
    let lockBusy = false;
    const booked = Deferred.makeUnsafe<void>();
    const kv: P.KeyValueStoreService = {
      ...sBusy.kv,
      tryAcquireLease: (k, ttl) =>
        lockBusy ? Effect.succeed(null) : sBusy.kv.tryAcquireLease(k, ttl),
    };
    const proofs: typeof sBusy.proofs = {
      ...sBusy.proofs,
      write: (b) =>
        Effect.tap(sBusy.proofs.write(b), () =>
          b.insert?.some((p) => p.state === "held")
            ? Effect.sync(() => Deferred.doneUnsafe(booked, Exit.void))
            : Effect.void,
        ),
    };
    const hBusy = mk({
      storage: { ...sBusy, kv, proofs },
      send: () => ((lockBusy = true), Promise.resolve(sw13())),
    });
    await hBusy.seed(mint, [...psA, ...psB]);
    const rBusy = await hBusy.run(
      Effect.gen(function* () {
        yield* TestClock.adjust("1000 seconds");
        const f = yield* Effect.forkChild(
          Effect.result(Effect.flatMap(M.Melt, (m) => m.melt(draft))),
        );
        yield* Deferred.await(booked);
        return {
          ops: yield* sBusy.operations.loadAll,
          ps: yield* sBusy.proofs.loadUnspent,
          res: yield* H.runOnTestClock(Fiber.join(f), "1 second"),
        };
      }).pipe(Effect.provide(TestClock.layer())),
    );
    expect(onlyMelt(rBusy.ops)).toMatchObject({
      status: "pending",
      counter: null,
    });
    assert(rBusy.res._tag === "Failure");
    expect(H.amountIn(rBusy.ps, "held")).toBe(13);
    expect(rBusy.res.failure._tag).toBe("CounterLockTimeout");
    const hSpent = mk({
      melt: async () => (
        await hSpent.seed(mint, chg1, "spent"),
        mRes("PAID", chg1)
      ),
    });
    expect(H.stateOf((await hSpent.go()).proofs, "chg")).toBe("spent");
    const hCol = mk({
      melt: (c) =>
        c.counter < 100
          ? H.failMint(11005, "outputs have already been signed")
          : Promise.resolve(mRes("PAID", chg1)),
      restore: { proofs: [], lastCounterWithSignature: 99 },
    });
    const rCol = await hCol.goOk();
    expect(hCol.meltCalls.map((c) => c.counter)).toEqual([66, 100]);
    expect(rCol.counter).toBe("102");
    const rRej = await mk({
      melt: () => H.failMint(20003, "unable to pay"),
    }).goErr();
    expect(rRej.err).toMatchObject({ _tag: "MintRejected", code: 20003 });
    expect(H.secretsOf(H.proofsIn(rRej.proofs, "available"))).toEqual([
      "k1",
      "m1",
      "m2",
      "m3",
    ]);
    const rPoll = await mk({
      melt: "PENDING",
      check: "PAID",
      restore: chg1,
    }).goOk();
    expect(rPoll.ok).toMatchObject({ feePaid: 2, changeAmount: 1 });
    expect(
      (await mk({ melt: H.failNet, check: "UNPAID" }).goErr()).err._tag,
    ).toBe("PaymentPending");
    let [reach, drop] = [() => {}, () => {}];
    const melting = new Promise<void>((r) => (reach = r));
    const resp = new Promise<never>(
      (_, rej) => (drop = () => rej(new TypeError("fetch failed"))),
    );
    const hPast = mk({ melt: () => (reach(), resp), check: "UNPAID" });
    await hPast.seed(mint, [...psA, ...psB]);
    const rPast = await hPast.run(
      Effect.gen(function* () {
        yield* TestClock.adjust("1000 seconds");
        const f = yield* Effect.forkChild(
          Effect.result(Effect.flatMap(M.Melt, (m) => m.melt(draft))),
        );
        yield* Effect.promise(() => melting);
        yield* TestClock.adjust("121 seconds");
        drop();
        return yield* Fiber.join(f);
      }).pipe(Effect.provide(TestClock.layer())),
    );
    assert(rPast._tag === "Failure");
    expect(rPast.failure._tag).toBe("PaymentFailed");
    expect(H.amountIn(await hPast.proofs(), "available")).toBe(14);
  });
  it("enforces quote lease, Melt.cost, maxTotal, resumePending, legacy KV, and invoice match", async () => {
    const sDup = H.freshStorage();
    await mk({ storage: sDup, melt: H.failNet, check: "UNPAID" }).go();
    const hRetry = mk({ storage: sDup, melt: "PAID", check: "UNPAID" });
    const dupD = new M.MeltDraft({
      ...draft,
      quoteId: D.QuoteId.make("quote-1"),
    });
    expect((await hRetry.goErr([[H.proof(16, "c1")]], dupD)).err._tag).toBe(
      "PaymentFailed",
    );
    expect(hRetry.sendCalls).toEqual([]);
    const sLease = H.freshStorage();
    const hRes = mk({ storage: sLease, check: "UNPAID" });
    const resumed: M.MeltResumeResult[] = [];
    const operations: P.OperationStoreService = {
      ...sLease.operations,
      insert: (op) =>
        Effect.tap(sLease.operations.insert(op), () =>
          Effect.promise(() => hRes.resume().then((r) => resumed.push(...r))),
        ),
    };
    const rLease = await mk({
      storage: { ...sLease, operations },
      melt: async () => mRes("PAID", chg1),
    }).goOk();
    expect(rLease.ok.paidAmount).toBe(10);
    expect(hRes.checkCalls).toEqual([]);
    expect(resumed).toMatchObject([{ status: "pending" }]);
    const quoted = new M.MeltQuote({
      quoteId: D.QuoteId.make("quote-1"),
      mint,
      amount: D.Amount.make(10),
      feeReserve: D.NonNegativeAmount.make(2),
      expiresAt: null,
    });
    const hCost = mk({ keysets: [H.feeKeyset(100)] });
    await hCost.seed(mint, [...psA, ...psB]);
    expect(await hCost.call((m) => m.cost(quoted))).toMatchObject({
      inputFee: 2,
      maxTotal: 14,
    });
    const mkMax = (selectProofsToSend?: LoadedWallet["selectProofsToSend"]) =>
      mk({
        keysets: [H.feeKeyset(100)],
        selectProofsToSend,
        send: async () => ({ keep: [], send: sw13().send }),
        melt: "PAID",
      });
    const maxD = (n: number) =>
      new M.MeltDraft({ mint, invoice, maxTotal: D.Amount.make(n) });
    expect((await mkMax().goErr([psA, psB], maxD(13))).err).toMatchObject({
      _tag: "MaxTotalExceeded",
      total: 14,
    });
    const unk = await mkMax(() => {
      throw new Error("No keyset found");
    }).goErr([psA, psB], maxD(14));
    expect(unk.err._tag).toBe("PaymentFailed");
    const okMax = await mkMax().goOk([psA, psB], maxD(14));
    expect(okMax.ok).toMatchObject({ paidAmount: 10, feePaid: 3, swapFee: 1 });
    const s1 = H.freshStorage();
    await interrupt(s1);
    const res1 = await mk({
      storage: s1,
      check: "PAID",
      restore: chg1,
    }).resume();
    expect(res1[0]).toMatchObject({
      status: "paid",
      receipt: { paidAmount: 10, feePaid: 2, changeAmount: 1 },
    });
    const s2 = H.freshStorage();
    await interrupt(s2);
    const p2 = onlyMelt(await Effect.runPromise(s2.operations.loadAll));
    await Effect.runPromise(
      s2.operations.insert(new P.NewOperation({ ...p2, counter: null })),
    );
    expect(await mk({ storage: s2, check: "PAID" }).resume()).toMatchObject([
      { status: "pending" },
    ]);
    const s3 = H.freshStorage();
    await interrupt(s3);
    const r3 = await mk({ storage: s3, check: H.failNet }).run(
      Effect.andThen(
        TestClock.adjust("48 hours"),
        Effect.flatMap(M.Melt, (m) => m.resumePending),
      ).pipe(Effect.provide(TestClock.layer())),
    );
    expect(r3[0]).toMatchObject({ status: "unresolved" });
    const s4 = H.freshStorage();
    await H.putLegacy(s4, LEGACY, mint, "quote-1", {
      quoteId: "quote-1",
      mint,
      unit: "sat",
      keysetId: H.KEYSET_HEX,
      invoice,
      amount: 10,
      feeReserve: 2,
      inputsTotal: 13,
      expiresAt: null,
      createdAt: Math.floor(Date.now() / 1000) - 60,
      blankCounter: 66,
    });
    const r4 = await mk({ storage: s4, check: "PAID", restore: chg1 }).resume();
    expect(r4[0]).toMatchObject({
      status: "paid",
      receipt: { changeAmount: 1 },
    });
    expect(await Effect.runPromise(s4.kv.listKeys(LEGACY))).toEqual([]);
    const mismatch = await mk({ check: { request: "lnbc1another" } }).meltErr(
      dupD,
    );
    expect(mismatch).toMatchObject({
      _tag: "MintRejected",
      detail: "melt quote does not match invoice",
    });
    const upperD = new M.MeltDraft({
      mint,
      invoice: D.Bolt11Invoice.make(invoice.toUpperCase()),
      quoteId: D.QuoteId.make("quote-1"),
    });
    expect(
      (await mk({ melt: "PAID", check: {} }).goOk([psA, psB], upperD)).ok
        .paidAmount,
    ).toBe(10);
  });
});
