import { createP2PKsecret, Keyset, type Proof } from "@cashu/cashu-ts";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import * as D from "../domain";
import { makeNewOperation } from "../internal/core";
import type { LoadedWallet } from "../mint/Mints";
import {
  makeInMemoryOperationStore,
  type OperationStoreService,
  type StoredOperation,
} from "../ports";
import * as H from "../testing/harness";
import { parseTokenText } from "../token/codec";
import { Receive, ReceiveDraft, type ReceiveUnlockOptions } from "./Receive";

const mint = D.MintUrl.make("https://mint.example");
const cKey = H.counterKeyOf(mint);
const srcPs = [H.proof(4, "src-a"), H.proof(2, "src-b")];
const rcvPs = [H.proof(4, "rcv-a"), H.proof(1, "rcv-b")];
const srcTok = H.encodeV4(mint, srcPs);
const foreignErr = new D.MintRejected({
  mint,
  code: null,
  detail: "its keyset belongs to https://owner.example",
  keysetOwner: D.MintUrl.make("https://owner.example"),
});
const opPairs = (ops: ReadonlyArray<StoredOperation>) =>
  ops.map((o) => [o.kind, o.status]);
const srcSpent = (s: string): H.ProofStateName =>
  s.startsWith("src-") ? "SPENT" : "UNSPENT";
const mk = (
  a: {
    keysets?: Keyset[];
    keyChain?: LoadedWallet["keyChain"];
    loadMint?: LoadedWallet["loadMint"];
    receive?: (c: number) => Promise<Proof[]>;
    restore?: () => Promise<{
      proofs: Proof[];
      lastCounterWithSignature?: number;
    }>;
    stateOf?: (s: string) => H.ProofStateName;
    checkProofsStates?: LoadedWallet["checkProofsStates"];
    load?: (
      m: D.MintUrl,
    ) => Effect.Effect<LoadedWallet, D.MintUnreachable | D.MintRejected>;
    opStore?: OperationStoreService;
    onKey?: (pk: string | undefined) => void;
  } = {},
) => {
  const counters: number[] = [];
  const restores: Array<{ start: number; count: number }> = [];
  const recvFn = a.receive ?? (async () => rcvPs);
  const swap = H.fakeReceiveSwap((_t, c) => (counters.push(c), recvFn(c)));
  const wallet = H.fakeWallet({
    keyChain: a.keyChain ?? H.fakeKeyChain(a.keysets),
    loadMint: a.loadMint ?? H.failNet,
    checkProofsStates: a.checkProofsStates ?? H.answerProofStates(a.stateOf),
    ...swap,
    completeSwap: (p, pk) => (a.onKey?.(pk), swap.completeSwap(p)),
    restore: (start, count) => {
      restores.push({ start, count });
      return a.restore ? a.restore() : Promise.reject(new Error("no restore"));
    },
  });
  const base = H.freshStorage();
  const r = H.makeSvcRunner(Receive, Receive.layerWithoutDependencies, {
    wallet,
    get: a.load,
    storage: a.opStore ? { ...base, operations: a.opStore } : base,
  });
  const seedInt = async () => {
    const t = await r.seedOp("receive", "pending", mint, srcTok, 6);
    await Effect.runPromise(
      r.storage.operations.update(t.id, {
        keysetId: D.KeysetId.make(H.KEYSET_HEX),
        counter: 1,
      }),
    );
    await r.kvSet(cKey, "3");
    return t;
  };
  const recvEff = (t: string, auto: boolean, opts?: ReceiveUnlockOptions) =>
    Effect.flatMap(Receive, (s) =>
      s.receive(new ReceiveDraft({ text: t, automatic: auto }), opts),
    );
  return {
    ...r,
    wallet,
    counters,
    restores,
    seedInt,
    recv: (t: string = srcTok, auto = false, o?: ReceiveUnlockOptions) =>
      r.run(recvEff(t, auto, o)),
    recvErr: (t: string = srcTok, auto = false, o?: ReceiveUnlockOptions) =>
      r.runErr(recvEff(t, auto, o)),
    resume: () => r.call((s) => s.resumeDeferred()),
  };
};

describe("Receive.receive", () => {
  it("swaps deterministically, stores proofs, redacts events, checks fees, and dedupes", async () => {
    const h = mk();
    const rec = await h.recv();
    expect(rec).toMatchObject({ mint, unit: "sat", amount: 5 });
    expect(parseTokenText(rec.tokenText)?.amount).toBe(5);
    expect(await h.ops()).toMatchObject([
      { kind: "receive", status: "done", amount: 6, error: null },
    ]);
    expect(H.secretsOf(await h.proofs())).toEqual(["rcv-a", "rcv-b"]);
    expect([h.counters, await h.kvGet(cKey)]).toEqual([[1], "3"]);
    expect(h.events.map((e) => e._tag)).toEqual([
      "OperationChanged",
      "CounterAdvanced",
      "ProofsChanged",
      "OperationChanged",
      "OperationSucceeded",
    ]);
    const ser = JSON.stringify(h.events);
    expect(ser).not.toContain("cashu");
    expect(ser).not.toContain("rcv-a");
    expect(await h.recvErr()).toMatchObject({
      _tag: "TokenAlreadyKnown",
      operationId: rec.operationId,
    });
    const keysets = [new Keyset(H.KEYSET_HEX, "sat", true, 100)];
    const hDust = mk({ keysets });
    const dustErr = await hDust.recvErr(H.encodeV4(mint, [H.proof(1, "dust")]));
    expect(dustErr).toMatchObject({
      _tag: "AmountConsumedByFee",
      amount: 1,
      fee: 1,
    });
    expect(hDust.counters).toEqual([]);
    const hNet = mk({ keysets, receive: async () => [H.proof(1, "rcv")] });
    const two1 = H.encodeV4(mint, [H.proof(1, "a"), H.proof(1, "b")]);
    expect((await hNet.recv(two1)).amount).toBe(1);
    expect(await hNet.recvErr(two1)).toMatchObject({
      _tag: "TokenAlreadyKnown",
      receivedAmount: 1,
    });
    const hSend = mk();
    const send = await hSend.seedOp(
      "send",
      "issued",
      mint,
      H.encodeV4(mint, [H.proof(6, "other")]),
      6,
    );
    await hSend.seed(mint, [srcPs[0]], "handedOut", send.id);
    expect(await hSend.recvErr()).toMatchObject({
      _tag: "TokenAlreadyKnown",
      operationId: send.id,
    });
  });
  it("refuses spent tokens, defers on PENDING/partial states, and handles v2/rotated/foreign keysets", async () => {
    const hSpent = mk({
      stateOf: (s) => (s === "src-a" ? "SPENT" : "UNSPENT"),
    });
    expect((await hSpent.recvErr())._tag).toBe("TokenAlreadySpent");
    expect(await hSpent.ops()).toEqual([]);
    const doneOp = makeNewOperation({
      kind: "receive",
      status: "done",
      mint,
      unit: D.CurrencyUnit.make("sat"),
      amount: D.Amount.make(6),
      tokenText: srcTok,
      createdAt: D.UnixSeconds.make(1_700_000_000),
    });
    const elsewhere = await Effect.runPromise(
      makeInMemoryOperationStore().insert(doneOp),
    );
    for (const checkProofsStates of [
      H.answerProofStates((s) => (s === "src-a" ? "PENDING" : "SPENT")),
      (ps: Parameters<LoadedWallet["checkProofsStates"]>[0]) =>
        H.answerProofStates(() => "SPENT")(ps.slice(1)),
    ]) {
      const h = mk({
        checkProofsStates,
        receive: () => H.failMint(11001, "Token already spent."),
      });
      const err = await h.recvErr();
      assert(err._tag === "ReceiveDeferred");
      expect(err.operationId).not.toBe(elsewhere.id);
      expect(opPairs(await h.ops())).toEqual([["deferredReceive", "pending"]]);
    }
    const v2Id =
      "01ba87f253ad005f869fbd4828d14bb912c907c266202d34ff4cab9e761ce39104";
    const v2Tok = H.encodeV4(
      mint,
      srcPs.map((p) => ({ ...p, id: v2Id })),
    );
    const hUnres = mk({ loadMint: async () => undefined });
    expect(await hUnres.recvErr(v2Tok)).toMatchObject({
      _tag: "TokenParseFailed",
      reason: "undecodable",
    });
    const ks2: Keyset[] = [];
    const hRefr = mk({
      keysets: ks2,
      loadMint: async () => void ks2.push(new Keyset(v2Id, "sat", true, 0)),
    });
    expect((await hRefr.recv(v2Tok)).amount).toBe(5);
    const opStore = makeInMemoryOperationStore();
    const hSync = mk({
      opStore,
      checkProofsStates: async (ps) => (
        await Effect.runPromise(opStore.insert(doneOp)),
        H.answerProofStates()(ps)
      ),
    });
    expect((await hSync.recvErr())._tag).toBe("TokenAlreadyKnown");
    const retHex = "00b4ec1f98541dfb";
    const loaded = new Set<string>();
    const rotKs = [
      new Keyset(H.KEYSET_HEX, "sat", true, 0),
      new Keyset(retHex, "sat", false, 0),
    ];
    const hRot = mk({
      keyChain: {
        getKeysets: () => rotKs,
        ensureKeysetKeys: async (id) => (
          loaded.add(id),
          new Keyset(id, "sat", id === H.KEYSET_HEX, 0)
        ),
      },
      receive: () =>
        loaded.has(retHex)
          ? Promise.resolve([H.proof(4, "fresh-a")])
          : Promise.reject(new Error("no key")),
    });
    const oldTok = H.encodeV4(mint, [{ ...H.proof(4, "old-a"), id: retHex }]);
    expect((await hRot.recv(oldTok)).amount).toBe(4);
    const hFor = mk({ load: () => Effect.fail(foreignErr) });
    expect(await hFor.recvErr()).toEqual(foreignErr);
    expect(await hFor.ops()).toEqual([]);
  });
  it("retries failed receives, recovers stale counters, serializes concurrent receives, and restores interrupted ones", async () => {
    let n = 0;
    const hRetry = mk({
      receive: () => (++n === 1 ? H.failNet() : Promise.resolve(rcvPs)),
    });
    expect((await hRetry.recvErr())._tag).toBe("MintUnreachable");
    expect((await hRetry.recv()).amount).toBe(5);
    expect(hRetry.counters).toEqual([1, 3]);
    const hCol = mk({
      receive: (c) =>
        c < 40
          ? H.failMint(11005, "outputs have already been signed")
          : Promise.resolve(rcvPs),
      restore: async () => ({ proofs: [], lastCounterWithSignature: 39 }),
    });
    await hCol.recv();
    expect([hCol.counters, await hCol.kvGet(cKey)]).toEqual([[1, 40], "42"]);
    let spent = false;
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const hConc = mk({
      receive: async () => {
        if (hConc.counters.length === 1) await gate;
        if (spent) return H.failMint(11001, "Token already spent.");
        spent = true;
        return rcvPs;
      },
    });
    const one = Effect.result(
      Effect.flatMap(Receive, (r) =>
        r.receive(new ReceiveDraft({ text: srcTok })),
      ),
    );
    const rConc = await hConc.run(
      Effect.andThen(
        TestClock.setTime(1_700_000_000_000),
        H.runOnTestClock(
          Effect.all(
            [
              one,
              Effect.delay(one, "16 seconds"),
              Effect.delay(Effect.sync(release), "17 seconds"),
            ],
            {
              concurrency: "unbounded",
            },
          ),
          "1 second",
        ),
      ).pipe(Effect.provide(TestClock.layer())),
    );
    expect(rConc[0]._tag).toBe("Success");
    assert(rConc[1]._tag === "Failure");
    expect(rConc[1].failure._tag).toBe("TokenAlreadyKnown");
    expect(hConc.counters).toHaveLength(1);
    const hRest = mk({
      restore: async () => ({ proofs: rcvPs }),
      stateOf: srcSpent,
    });
    const tRest = await hRest.seedInt();
    expect((await hRest.recv()).operationId).toBe(tRest.id);
    expect(hRest.restores).toEqual([{ start: 1, count: 2 }]);
    expect(hRest.counters).toEqual([]);
    const hOther = mk({
      restore: async () => ({
        proofs: [H.proof(4, "other-a"), H.proof(1, "other-b")],
      }),
    });
    await hOther.seedInt();
    await hOther.recv();
    expect(hOther.counters).toEqual([3]);
    let swapped = false;
    const hLost = mk({
      receive: () => ((swapped = true), H.failNet()),
      restore: async () => ({ proofs: rcvPs }),
      stateOf: (s) => (swapped ? srcSpent(s) : "UNSPENT"),
    });
    expect((await hLost.recvErr())._tag).toBe("MintUnreachable");
    expect((await hLost.recv()).amount).toBe(5);
    const hEmpty = mk({
      restore: async () => ({ proofs: [] }),
      stateOf: srcSpent,
    });
    await hEmpty.seedInt();
    expect((await hEmpty.recvErr())._tag).toBe("TokenAlreadySpent");
    expect((await hEmpty.ops())[0]).toMatchObject({
      status: "pending",
      counter: 1,
    });
    const hPend = mk({
      restore: async () => ({ proofs: rcvPs }),
      stateOf: (s) => (s === "rcv-b" ? "PENDING" : srcSpent(s)),
    });
    await hPend.seedInt();
    expect((await hPend.recvErr())._tag).toBe("MintUnreachable");
    expect(await hPend.proofs()).toEqual([]);
  });
  it("resumes deferrals, blocks auto-replay of closed deferrals, enforces P2PK, and accepts NUT-18 payloads", async () => {
    const flaky = (st?: (s: string) => H.ProofStateName) => {
      const up = { now: false };
      const ans = H.answerProofStates(st);
      return {
        ...mk({ checkProofsStates: (ps) => (up.now ? ans(ps) : H.failNet()) }),
        up,
      };
    };
    const h1 = flaky();
    const d1 = await h1.recvErr();
    assert(d1._tag === "ReceiveDeferred");
    h1.up.now = true;
    expect((await h1.resume())[0]).toMatchObject({
      operationId: d1.operationId,
      status: "received",
    });
    const h2 = flaky(() => "SPENT");
    await h2.recvErr();
    h2.up.now = true;
    expect((await h2.resume()).map((r) => r.status)).toEqual(["closed"]);
    expect((await h2.ops())[0]?.status).toBe("failed");
    const h3 = flaky();
    await h3.recvErr();
    await h3.seedOp("receive", "done", mint, srcTok, 6);
    await h3.resume();
    expect(opPairs(await h3.ops())).toEqual([
      ["deferredReceive", "done"],
      ["receive", "done"],
    ]);
    const h4 = flaky();
    await h4.recvErr();
    h4.up.now = true;
    const resEff = Effect.flatMap(Receive, (r) => r.resumeDeferred());
    const res4 = await h4.run(
      Effect.all([resEff, resEff], { concurrency: "unbounded" }),
    );
    expect(res4.flat().map((r) => r.status)).toEqual(
      expect.arrayContaining(["received", "closed"]),
    );
    expect(h4.counters).toEqual([1]);
    for (const st of ["done", "failed"] as const) {
      const ref: { up: boolean; w?: LoadedWallet } = { up: false };
      const h = mk({
        load: () =>
          ref.up && ref.w
            ? Effect.succeed(ref.w)
            : Effect.fail(new D.MintUnreachable({ mint, detail: "down" })),
      });
      ref.w = h.wallet;
      const closed = await h.seedOp("deferredReceive", st, mint, srcTok, 6);
      const want = { _tag: "TokenAlreadyKnown", operationId: closed.id };
      expect(await h.recvErr(srcTok, true)).toMatchObject(want);
      ref.up = true;
      expect(await h.recvErr(srcTok, true)).toMatchObject(want);
    }
    const ownerKey = D.P2pkUnlockingKey.make("0".repeat(63) + "1");
    const otherKey = D.P2pkUnlockingKey.make("0".repeat(63) + "2");
    const ownerPk = D.p2pkPubkeyOf(ownerKey);
    const lockedTok = H.encodeV4(mint, [
      { ...H.proof(4, ""), secret: createP2PKsecret(ownerPk) },
      { ...H.proof(2, ""), secret: createP2PKsecret(ownerPk) },
    ]);
    const keys: Array<string | undefined> = [];
    const hLock = mk({ onKey: (k) => keys.push(k) });
    expect(await hLock.recvErr(lockedTok)).toMatchObject({
      _tag: "TokenLocked",
      pubkeys: [ownerPk],
    });
    expect(
      (await hLock.recvErr(lockedTok, false, { unlockingKey: otherKey }))._tag,
    ).toBe("TokenLocked");
    expect(
      (await hLock.recv(lockedTok, false, { unlockingKey: ownerKey })).amount,
    ).toBe(5);
    expect(keys).toEqual([ownerKey]);
    const payload = JSON.stringify({
      id: "pay-1",
      mint,
      unit: "sat",
      proofs: srcPs.map((p) => ({
        id: p.id,
        amount: p.amount.toNumber(),
        secret: p.secret,
        C: p.C,
      })),
    });
    expect((await mk().recv(payload)).amount).toBe(5);
  });
});
