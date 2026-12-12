import * as C from "@cashu/cashu-ts";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { Deferred, Effect, Fiber, Layer, ManagedRuntime, Result } from "effect";
import * as S from "../../src";
import { FEE_PROBE_CACHE_KEY_PREFIX } from "../../src/feeProbe/FeeProbe";
import * as H from "../../src/testing/harness";
import * as T from "./helpers";

const rcv = (text: string) =>
  Effect.flatMap(S.Receive, (r) => r.receive(new S.ReceiveDraft({ text })));
const snd = (
  amount: number,
  produceAs: "issued" | "pending" = "issued",
  lockTo?: ReturnType<typeof S.parseP2pkPubkey>,
) =>
  Effect.flatMap(S.Send, (s) =>
    s.send(
      new S.SendDraft({
        mint: T.mintUrl,
        amount: S.Amount.make(amount),
        produceAs,
        ...(lockTo ? { lockTo } : {}),
      }),
    ),
  );
const runW = <A, E>(
  p: Effect.Effect<A, E, S.LinkshuServices>,
  cfg: Partial<Parameters<typeof S.runLinkshu>[0]> = {},
) => S.runLinkshu({ bip39Seed: T.randomSeed(), ...cfg }, p);

describe("wallet flows against the local mint", () => {
  it("receives net of input fee and recovers a stale counter", async () => {
    const funded = await T.fundProofs(10);
    const tok = T.tokenOf(funded);
    const { receipt, proofs } = await T.receiveOnce(T.randomSeed(), tok);
    expect(receipt).toMatchObject({
      mint: T.mintUrl,
      unit: "sat",
      amount: 10 - T.inputFee(funded.length),
    });
    expect(T.availableTotalOf(proofs)).toBe(receipt.amount);
    expect(S.parseTokenText(receipt.tokenText)?.amount).toBe(receipt.amount);
    expect(receipt.tokenText).not.toBe(tok);
    const seed = T.randomSeed();
    const [p1, p2] = [await T.fundProofs(8), await T.fundProofs(8)];
    const [r1, r2] = [
      await T.receiveOnce(seed, T.tokenOf(p1)),
      await T.receiveOnce(seed, T.tokenOf(p2)),
    ];
    expect(r1.receipt.amount).toBe(8 - T.inputFee(p1.length));
    expect(r2.receipt.amount).toBe(8 - T.inputFee(p2.length));
    expect(T.availableTotalOf(r2.proofs)).toBe(r2.receipt.amount);
    expect(r2.receipt.tokenText).not.toBe(r1.receipt.tokenText);
  });
  it("resumes a receive interrupted before storing proofs", async () => {
    const text = await T.fundToken(32);
    const st = T.durableStorage();
    const cfg = { bip39Seed: T.randomSeed(), ...st.layers };
    const reached = Effect.runSync(Deferred.make<void>());
    const pause = Effect.andThen(
      Deferred.succeed(reached, undefined),
      Effect.never,
    );
    const rt = ManagedRuntime.make(
      S.linkshuServices({
        ...cfg,
        proofStore: Layer.succeed(S.ProofStore, {
          ...st.proofs,
          write: (b) =>
            (b.insert?.length ?? 0) > 0
              ? Effect.andThen(pause, st.proofs.write(b))
              : st.proofs.write(b),
        }),
      }),
    );
    const fiber = rt.runFork(rcv(text));
    try {
      await Effect.runPromise(
        Deferred.await(reached).pipe(Effect.timeout("10 seconds")),
      );
    } finally {
      await Effect.runPromise(Fiber.interrupt(fiber));
      await rt.dispose();
    }
    const res = await S.runLinkshu(
      cfg,
      Effect.gen(function* () {
        const t = yield* S.Tokens;
        return {
          retry: yield* Effect.result(rcv(text)),
          transfers: yield* t.transfers,
          balances: yield* t.balances,
        };
      }),
    );
    const [tr] = res.transfers;
    assert(tr !== undefined && Result.isSuccess(res.retry));
    expect(res.transfers).toHaveLength(1);
    expect(tr.status).toBe("done");
    expect(res.balances.total).toBe(31);
    expect(res.retry.success).toMatchObject({ operationId: tr.id, amount: 31 });
    const w = await T.loadMintWallet();
    const states = await w.checkProofsStates(
      C.getDecodedToken(text, [w.keysetId]).proofs,
    );
    expect(states.every((s) => s.state === "SPENT")).toBe(true);
  });
  it("sends a token another wallet can receive and excludes NUT-07 spent proofs", async () => {
    const funded = await T.fundToken(20);
    const a = await runW(
      Effect.gen(function* () {
        const funding = yield* rcv(funded);
        const receipt = yield* snd(5, "issued");
        return {
          funding,
          receipt,
          transfers: yield* (yield* S.Tokens).transfers,
          proofs: yield* H.allProofs,
        };
      }),
    );
    expect(a.funding.amount).toBe(
      5 + a.receipt.changeAmount + a.receipt.feePaid,
    );
    expect(H.amountIn(a.proofs, "handedOut")).toBe(5);
    expect(H.amountIn(a.proofs, "available")).toBe(a.receipt.changeAmount);
    expect(
      a.transfers.find((t) => t.id === a.receipt.operationId),
    ).toMatchObject({ kind: "send", status: "issued", amount: 5 });
    const b = await T.receiveOnce(T.randomSeed(), a.receipt.tokenText);
    expect(b.receipt.amount).toBe(5 - T.inputFee(a.receipt.proofs.length));
    expect(T.availableTotalOf(b.proofs)).toBe(b.receipt.amount);
    const stale = await T.fundProofs(4);
    await T.receiveOnce(T.randomSeed(), T.tokenOf(stale));
    const funded2 = await T.fundToken(10);
    const s2 = await runW(
      Effect.gen(function* () {
        const funding = yield* rcv(funded2);
        yield* (yield* S.ProofStore).write({
          insert: T.availableRowsOf(stale),
        });
        return {
          funding,
          receipt: yield* snd(3, "pending"),
          proofs: yield* H.allProofs,
        };
      }),
    );
    const staleSec = new Set(stale.map((p) => p.secret));
    expect(s2.receipt.amount).toBe(3);
    expect(s2.funding.amount).toBe(
      3 + s2.receipt.changeAmount + s2.receipt.feePaid,
    );
    expect(
      s2.proofs
        .filter((p) => staleSec.has(p.secret))
        .every((p) => p.state === "spent"),
    ).toBe(true);
  });
  it("sends P2PK-locked tokens to an x-only odd-y key and only its holder receives", async () => {
    let ownerKey: S.P2pkUnlockingKey | null = null;
    while (!ownerKey) {
      const sec = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
      if (bytesToHex(C.getPubKeyFromPrivKey(hexToBytes(sec))).startsWith("03"))
        ownerKey = S.P2pkUnlockingKey.make(sec);
    }
    const lockTo = S.parseP2pkPubkey(
      bytesToHex(C.getPubKeyFromPrivKey(hexToBytes(ownerKey))).slice(2),
    );
    assert(lockTo !== null);
    const funded = await T.fundToken(32);
    const sent = await runW(
      Effect.gen(function* () {
        expect((yield* (yield* S.Mints).info(T.mintUrl)).supportsP2pk).toBe(
          true,
        );
        yield* rcv(funded);
        return yield* snd(8, "pending", lockTo);
      }),
    );
    const out = await runW(
      Effect.gen(function* () {
        const r = yield* S.Receive;
        const d = new S.ReceiveDraft({ text: sent.tokenText });
        return {
          withoutKey: yield* Effect.result(r.receive(d)),
          received: yield* r.receive(d, { unlockingKey: ownerKey }),
        };
      }),
    );
    assert(out.withoutKey._tag === "Failure");
    expect(sent.lockTo).toBe(lockTo);
    expect(out.withoutKey.failure._tag).toBe("TokenLocked");
    expect(out.received.amount).toBe(8 - T.inputFee(sent.proofs.length));
  });
  it("bulk reclaims NFC tokens and closed sends and closes claimed issued sends", async () => {
    const funded = await T.fundToken(128);
    const rec = await runW(
      Effect.gen(function* () {
        const t = yield* S.Tokens;
        yield* rcv(funded);
        const closed = yield* snd(16, "pending");
        yield* t.forget(closed.operationId);
        const nfc = yield* snd(16, "issued");
        yield* t.markExternalized(nfc.operationId);
        const before = yield* t.balances;
        const sel = (yield* H.allProofs)
          .filter((p) => p.state === "handedOut" || p.state === "externalized")
          .map((p) => p.id);
        return {
          closed,
          nfc,
          before,
          report: yield* t.reclaim(sel),
          again: yield* t.reclaim(sel),
          transfers: yield* t.transfers,
          after: yield* t.balances,
        };
      }),
    );
    expect(rec.report.unresolvedProofs).toEqual([]);
    expect(rec.after.total).toBe(rec.before.total + rec.report.reclaimedAmount);
    expect(rec.again.reclaimedAmount).toBe(0);
    expect(
      rec.transfers.every((t) => t.kind !== "send" || t.status === "returned"),
    ).toBe(true);
    await expect(T.claimExternally(rec.closed.tokenText)).rejects.toThrow();
    await expect(T.claimExternally(rec.nfc.tokenText)).rejects.toThrow();
    const fundedVal = await T.fundToken(20);
    const val = await runW(
      Effect.gen(function* () {
        yield* rcv(fundedVal);
        const receipt = yield* snd(5, "issued");
        expect((yield* (yield* S.Validation).checkIssued).claimed).toEqual([]);
        yield* Effect.promise(() => T.claimExternally(receipt.tokenText));
        return {
          receipt,
          report: yield* (yield* S.Validation).checkIssued,
          transfers: yield* (yield* S.Tokens).transfers,
          proofs: yield* H.allProofs,
        };
      }),
    );
    expect(val.report.claimed).toMatchObject([
      { operationId: val.receipt.operationId, amount: val.receipt.amount },
    ]);
    expect(
      val.transfers.find((t) => t.id === val.receipt.operationId)?.status,
    ).toBe("done");
    expect(H.amountIn(val.proofs, "available")).toBe(val.receipt.changeAmount);
  });
  it("restores and reclaims balances across both mints with progress and caches fee probes", async () => {
    const seed = T.randomSeed();
    const [srcTok, tgtTok] = [
      await T.fundToken(16, T.mintUrl),
      await T.fundToken(16, T.targetMintUrl),
    ];
    await runW(Effect.andThen(rcv(srcTok), rcv(tgtTok)), { bip39Seed: seed });
    const prog: S.RestoreProgress[] = [];
    const { result, proofs } = await runW(
      Effect.gen(function* () {
        const res = yield* (yield* S.Restore).restoreAndReclaim(
          new S.RestoreDraft({ mints: [T.mintUrl, T.targetMintUrl] }),
          (u) => prog.push(u),
        );
        return { result: res, proofs: yield* H.allProofs };
      }),
      { bip39Seed: seed },
    );
    const total = prog.find((u) => u.phase === "scanning")?.totalKeysets;
    expect(total).toBeGreaterThanOrEqual(2);
    expect(prog.at(-1)).toEqual({
      phase: "refreshing",
      totalMints: 2,
      totalKeysets: total,
      completedKeysets: total,
    });
    expect(result.restore.scannedMints).toEqual([T.mintUrl, T.targetMintUrl]);
    expect(result.reclaim.unresolvedProofs).toEqual([]);
    expect(T.availableTotalOf(proofs)).toBe(result.reclaim.reclaimedAmount);
    const kv = S.makeInMemoryKeyValueStore();
    const draft = new S.FeeProbeDraft({
      mint: T.mintUrl,
      probeMint: T.targetMintUrl,
      amount: S.Amount.make(1_000),
    });
    const probe = () =>
      runW(
        Effect.flatMap(S.FeeProbe, (p) => p.probeLightningFee(draft)),
        { keyValueStore: Layer.succeed(S.KeyValueStore, kv) },
      );
    const first = await probe();
    expect(first).toMatchObject({
      mint: T.mintUrl,
      probeMint: T.targetMintUrl,
    });
    expect(
      await Effect.runPromise(kv.listKeys(FEE_PROBE_CACHE_KEY_PREFIX)),
    ).toHaveLength(1);
    expect(await probe()).toEqual(first);
  });
  it("recovers a CDK historical-output collision (11008) after restarting with fresh counters", async () => {
    const seed = T.randomSeed();
    const prev = new C.Wallet(new C.Mint(T.mintUrl), {
      unit: "sat",
      bip39seed: seed,
    });
    await prev.loadMint();
    const used = await prev.prepareSwapToSend(
      2,
      await T.fundProofs(32),
      undefined,
      {
        send: { type: "deterministic", counter: 1 },
        keep: { type: "deterministic", counter: 65 },
      },
    );
    const usedOuts = new Set(
      [...(used.sendOutputs ?? []), ...(used.keepOutputs ?? [])].map(
        (o) => o.blindedMessage.B_,
      ),
    );
    await prev.completeSwap(used);
    const srcPs = await T.fundProofs(32);
    const origSwap = C.Mint.prototype.swap;
    let [collisions, ok] = [0, 0];
    const spy = vi
      .spyOn(C.Mint.prototype, "swap")
      .mockImplementation(async function (this: C.Mint, payload, customReq) {
        try {
          const res = await origSwap.call(this, payload, customReq);
          ok += 1;
          expect(payload.outputs.every((o) => !usedOuts.has(o.B_))).toBe(true);
          return res;
        } catch (e) {
          if (!(e instanceof C.MintOperationError) || e.code !== 11003) throw e;
          collisions += 1;
          throw new C.MintOperationError(11008, "Duplicate outputs");
        }
      });
    const res = await runW(
      Effect.gen(function* () {
        yield* (yield* S.ProofStore).write({
          insert: T.availableRowsOf(srcPs),
        });
        return { receipt: yield* snd(2, "issued"), proofs: yield* H.allProofs };
      }),
      { bip39Seed: seed },
    ).finally(() => spy.mockRestore());
    expect([collisions, ok, H.amountIn(res.proofs, "spent")]).toEqual([
      1, 1, 32,
    ]);
    expect(res.receipt).toMatchObject({
      amount: 2,
      changeAmount: 29,
      feePaid: 1,
    });
    for (const st of ["handedOut", "available"] as const) {
      const ps = T.toCashuProofs(H.proofsIn(res.proofs, st));
      expect(
        (await prev.checkProofsStates(ps)).every((e) => e.state === "UNSPENT"),
      ).toBe(true);
      await T.claimExternally(T.tokenOf(ps));
      expect(
        (await prev.checkProofsStates(ps)).every((e) => e.state === "SPENT"),
      ).toBe(true);
    }
  });
});
