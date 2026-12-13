import { createECDH } from "node:crypto";
import * as C from "@cashu/cashu-ts";
import { hexToBytes } from "@noble/hashes/utils.js";
import { bech32 } from "@scure/base";
import { Deferred, Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { vi } from "vitest";
import { Proof } from "../codec";
import * as D from "../domain";
import * as H from "../testing/harness";
import * as Core from "./core";
import * as F from "./flows";

const mint = H.TEST_MINT;
const ksId = D.KeysetId.make(H.KEYSET_HEX);
const scope = { mint, unit: H.SAT, keysetId: ksId };
const runP = Effect.runPromise;
const secs = (ps: ReadonlyArray<D.StoredProof>, st: D.ProofState) =>
  H.secretsOf(H.proofsIn(ps, st));
const cOf = (t: C.OutputType | undefined) =>
  t?.type === "deterministic" ? t.counter : -1;

describe("p2pk, leases, counters, checkProofStates & fastBlind", () => {
  it("parses/derives P2PK keys and enforces exclusive/expiring KV leases", async () => {
    const genX =
      "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
    const npub = bech32.encode("npub", bech32.toWords(hexToBytes(genX)));
    for (const raw of [genX, npub, ` nostr:${npub.toUpperCase()} `])
      expect(D.parseP2pkPubkey(raw)).toBe(`02${genX}`);
    expect(D.parseP2pkPubkey(`03${genX}`)).toBe(`03${genX}`);
    for (const bad of ["02" + "00".repeat(32), "npub1notakey", "04" + genX])
      expect(D.parseP2pkPubkey(bad)).toBeNull();
    expect(D.p2pkPubkeyOf(D.P2pkUnlockingKey.make("0".repeat(63) + "1"))).toBe(
      `02${genX}`,
    );

    const kv = D.makeInMemoryKeyValueStore();
    const l1 = await runP(kv.tryAcquireLease("k", 60_000));
    const foreign = await runP(kv.tryAcquireLease("other", 60_000));
    assert(l1 && foreign);
    expect(await runP(kv.tryAcquireLease("k", 60_000))).toBeNull();
    await runP(kv.releaseLease("k", foreign));
    expect(await runP(kv.tryAcquireLease("k", 60_000))).toBeNull();
    await runP(kv.releaseLease("k", l1));
    expect(await runP(kv.tryAcquireLease("k", 60_000))).not.toBeNull();

    const kvT = D.makeInMemoryKeyValueStore();
    expect(
      await runP(
        Effect.gen(function* () {
          const [l, f] = [
            yield* kvT.tryAcquireLease("k", 1_000),
            yield* kvT.tryAcquireLease("other", 1_000),
          ];
          assert(l && f);
          yield* TestClock.adjust("800 millis");
          yield* kvT.renewLease("k", f, 60_000);
          yield* kvT.renewLease("k", l, 1_000);
          yield* TestClock.adjust("800 millis");
          const alive = yield* kvT.tryAcquireLease("k", 1_000);
          yield* TestClock.adjust("201 millis");
          return [alive, (yield* kvT.tryAcquireLease("k", 1_000)) !== null];
        }).pipe(Effect.provide(TestClock.layer())),
      ),
    ).toEqual([null, true]);

    const kvR = D.makeInMemoryKeyValueStore();
    expect(
      await runP(
        Effect.gen(function* () {
          const [entered, finish] = [
            yield* Deferred.make<void>(),
            yield* Deferred.make<void>(),
          ];
          const h = yield* Deferred.succeed(entered, undefined).pipe(
            Effect.andThen(Deferred.await(finish)),
            Core.withKeyLease(kvR, "k", { ttlMs: 1_000 }),
            Effect.forkChild,
          );
          yield* Deferred.await(entered);
          yield* TestClock.adjust("1500 millis");
          const past = yield* kvR.tryAcquireLease("k", 1_000);
          yield* Deferred.succeed(finish, undefined);
          yield* Fiber.join(h);
          return [past, (yield* kvR.tryAcquireLease("k", 1_000)) !== null];
        }).pipe(Effect.provide(TestClock.layer())),
      ),
    ).toEqual([null, true]);

    const kv2 = D.makeInMemoryKeyValueStore();
    expect(await runP(kv2.tryAcquireLease("k", 60_000))).not.toBeNull();
    expect(
      await Effect.runPromiseExit(
        Effect.void.pipe(Core.withKeyLease(kv2, "k", { acquireTimeoutMs: 0 })),
      ),
    ).toEqual(
      Exit.fail(
        expect.objectContaining({ _tag: "LeaseLockTimeout", key: "k" }),
      ),
    );
    const kv3 = D.makeInMemoryKeyValueStore();
    await runP(
      Effect.fail("boom").pipe(Core.withKeyLease(kv3, "k"), Effect.ignore),
    );
    expect(await runP(kv3.tryAcquireLease("k", 60_000))).not.toBeNull();
  });

  it("advances counters monotonically, probes collisions, checks proof chunks, and matches fastBlind", async () => {
    expect(Core.deterministicCounterKey(scope)).toBe(
      `linkshu.detCounter.https%3A%2F%2Fmint.example.sat.${H.KEYSET_HEX}`,
    );
    const kv = D.makeInMemoryKeyValueStore();
    const inspector = Effect.runSync(D.Inspector.orNoop);
    expect(await runP(Core.readCounter(kv, scope))).toBe(1);
    expect(
      await runP(Core.advanceCounterTo(kv, inspector, scope, 5, "used")),
    ).toBe(5);
    expect(
      await runP(
        Core.advanceCounterTo(kv, inspector, scope, 3, "collision-recovery"),
      ),
    ).toBe(5);
    const restore = vi.fn();
    const probeLastSignedCounter = vi.fn(async (s: number, n: number) =>
      s > 630 ? null : Math.min(s + n - 1, 630),
    );
    expect(
      await runP(
        Core.recoverFromCollision(
          {
            kv,
            inspector,
            wallet: { restore, probeLastSignedCounter },
            scope,
            fallbackBump: 128,
          },
          363,
          new C.MintOperationError(11002, "outputs have already been signed"),
        ),
      ),
    ).toBe(631);
    expect(await runP(Core.readCounter(kv, scope))).toBe(631);
    expect(restore).not.toHaveBeenCalled();
    expect(probeLastSignedCounter.mock.calls).toEqual([
      [363, 100, ksId],
      [463, 100, ksId],
      [563, 100, ksId],
      [631, 100, ksId],
    ]);

    const mkP = (secret: string) =>
      new Proof({
        id: ksId,
        amount: D.Amount.make(1),
        secret,
        C: H.PUBKEY_HEX,
      });
    const mkW = (
      ans: (ss: ReadonlyArray<string>) => Promise<Array<H.ProofStateName>>,
    ) =>
      H.fakeWallet({
        checkProofsStates: (ps) => {
          const ss = ps.map((p) => p.secret ?? "");
          return ans(ss).then((ns) =>
            ns.map((state, i) => ({ Y: ss[i] ?? "", state, witness: null })),
          );
        },
      });
    const ins = Array.from({ length: 220 }, (_, i) => mkP(`p-${i}`));
    const res = await runP(
      Core.checkProofStates(
        mkW((ss) =>
          Promise.resolve(
            ss[0] === "p-0"
              ? ["UNSPENT", "SPENT"]
              : ss[0] === "p-100"
                ? [
                    ...Array.from(
                      { length: 100 },
                      (): H.ProofStateName => "UNSPENT",
                    ),
                    "SPENT",
                    "SPENT",
                    "SPENT",
                  ]
                : ss.map((): H.ProofStateName => "SPENT"),
          ),
        ),
        mint,
        ins,
      ),
    );
    expect(res).toHaveLength(220);
    expect(
      [0, 1, 2, 99, 100, 199, 200, 219].map((i) => Core.answerAt(res, i)),
    ).toEqual([
      "unspent",
      "spent",
      "unknown",
      "unknown",
      "unspent",
      "unspent",
      "spent",
      "spent",
    ]);
    const spent = Core.spentSecrets(ins, res);
    expect(
      ["p-1", "p-2", "p-99", "p-100", "p-200"].map((s) => spent.has(s)),
    ).toEqual([true, false, false, false, true]);
    const failW = mkW((ss) =>
      ss[0] === "p-100"
        ? Promise.reject(new TypeError("chunk 2"))
        : Promise.resolve(ss.map((): H.ProofStateName => "SPENT")),
    );
    expect(
      await runP(
        Effect.flip(
          Core.checkProofStates(
            failW,
            mint,
            Array.from({ length: 250 }, (_, i) => mkP(`p-${i}`)),
          ),
        ),
      ),
    ).toMatchObject({ _tag: "MintUnreachable", mint });

    const nodeEcdh: Core.CreateEcdh = (curve) => createECDH(curve);
    const spy = vi.fn(nodeEcdh);
    const secret = new TextEncoder().encode("deadbeef".repeat(8));
    const r =
      0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcden;
    const [fast, ref] = [
      Core.fastBlindMessage(secret, r, spy),
      C.blindMessage(secret, r),
    ];
    expect(spy).toHaveBeenCalledWith("secp256k1");
    expect([fast.B_.toHex(true), fast.r, fast.secret]).toEqual([
      ref.B_.toHex(true),
      ref.r,
      ref.secret,
    ]);
    const seed = new Uint8Array(64).fill(7);
    for (const ks of [
      H.KEYSET_HEX,
      "016236b07d9752d5e6c819034d2b4772e71562edacf62e15ec9cdeaeafa4841d78",
    ])
      for (const c of [1, 42, 631]) {
        const f = Core.createFastDeterministicOutput(16, seed, c, ks, nodeEcdh);
        const e = C.OutputData.createSingleDeterministicData(16, seed, c, ks);
        expect([f.blindedMessage, f.blindingFactor, f.secret]).toEqual([
          e.blindedMessage,
          e.blindingFactor,
          e.secret,
        ]);
      }
  });
});

type Ans = "answer" | "lose" | "drop" | Error | { readonly ranThen: Error };
const mkSpend = (
  a: { stateOf?: (s: string) => H.ProofStateName; err?: unknown } = {},
) => {
  const checked: string[][] = [];
  const writes: D.ProofWrite[] = [];
  const [spent, pending, silent] = [
    new Set<string>(),
    new Set<string>(),
    new Set<string>(),
  ];
  const signed = new Map<number, C.Proof>();
  const restores: Array<[number, number]> = [];
  const previews = new WeakMap<
    C.SwapPreview,
    { send: number; keep: number; ins: string[] }
  >();
  const st: { ans: Ans } = { ans: "answer" };
  const store = D.makeInMemoryProofStore();
  const proofStore: D.ProofStoreService = {
    ...store,
    write: (b) => (writes.push(b), store.write(b)),
  };
  const kv = D.makeInMemoryKeyValueStore();
  const wallet = H.fakeWallet({
    prepareSwapToSend: async (_a, ps, _c, out) => {
      const pv: C.SwapPreview = {
        amount: C.Amount.from(4),
        fees: C.Amount.from(0),
        keysetId: H.KEYSET_HEX,
        inputs: ps.map((i) => ({ ...i, amount: C.Amount.from(i.amount) })),
        sendOutputs: [H.plannedOutput(4)],
        keepOutputs: [H.plannedOutput(2)],
      };
      previews.set(pv, {
        send: cOf(out?.send),
        keep: cOf(out?.keep),
        ins: ps.map((i) => i.secret),
      });
      return pv;
    },
    completeSwap: (pv) => {
      const sw = previews.get(pv);
      const { ans } = st;
      if (!sw) return Promise.reject(new Error("unknown"));
      if (ans instanceof Error) return Promise.reject(ans);
      if (ans === "drop") return H.failNet();
      if (signed.has(sw.send) || signed.has(sw.keep))
        return H.failMint(11005, "outputs have already been signed");
      const [send, keep] = [
        H.proof(4, `send@${sw.send}`),
        H.proof(2, `keep@${sw.keep}`),
      ];
      sw.ins.forEach((s) => spent.add(s));
      signed.set(sw.send, send).set(sw.keep, keep);
      if (typeof ans === "object") return Promise.reject(ans.ranThen);
      return ans === "lose"
        ? H.failNet()
        : Promise.resolve({ keep: [keep], send: [send] });
    },
    restore: async (start, count) => {
      restores.push([start, count]);
      const slots = [...signed.keys()].filter(
        (s) => s >= start && s < start + count,
      );
      return {
        proofs: slots.flatMap((s) => signed.get(s) ?? []),
        ...(slots.length
          ? { lastCounterWithSignature: Math.max(...slots) }
          : {}),
      };
    },
    checkProofsStates: (ps) => {
      checked.push(ps.map((e) => e.secret ?? ""));
      if (a.err !== undefined) return Promise.reject(a.err);
      if (ps.some((e) => silent.has(e.secret))) return Promise.resolve([]);
      return H.answerProofStates(
        a.stateOf ??
          ((s) =>
            pending.has(s) ? "PENDING" : spent.has(s) ? "SPENT" : "UNSPENT"),
      )(ps);
    },
  });
  const ctx = {
    kv,
    proofStore,
    inspector: H.recordingInspector().service,
    wallet,
    mint,
    unit: H.SAT,
    reason: "test",
  };
  return {
    ctx,
    checked,
    writes,
    st,
    spent,
    pending,
    silent,
    signed,
    restores,
    seed: (
      ps: C.Proof[] = [H.proof(6, "in-1")],
      state: D.ProofState = "available",
      m = mint,
    ) => {
      const rows = Core.toNewProofs(ps, m, H.SAT, state, null);
      assert(rows !== null);
      return runP(store.write({ insert: rows }));
    },
    swap: (sec = "in-1") =>
      Effect.runPromiseExit(
        F.swapProofsForAmount(
          { ...ctx, scope },
          {
            amount: D.Amount.make(4),
            proofs: Core.toDomainProofs([H.proof(6, sec)]) ?? [],
            available: 6,
          },
        ),
      ),
    select: () => runP(F.selectSpendableProofs(ctx)),
    attempt: () =>
      runP(
        Effect.flatMap(kv.listKeys(F.LOST_SWAP_KEY_PREFIX), (ks) =>
          ks[0] ? kv.get(ks[0]) : Effect.succeed(null),
        ),
      ),
    proofs: () => runP(store.all),
  };
};
const handedOut = (s: string) => {
  const rows = Core.toNewProofs(
    [H.proof(6, s)],
    mint,
    H.SAT,
    "handedOut",
    null,
  );
  assert(rows !== null);
  return { proofs: rows, reason: "send" };
};

describe("spend", () => {
  it("selects spendable proofs via NUT-07, settles swaps atomically, and handles lost-swap reclaim", async () => {
    const p = H.proof;
    const h = mkSpend({
      stateOf: (s) =>
        s === "gone" ? "SPENT" : s === "locked" ? "PENDING" : "UNSPENT",
    });
    await h.seed([p(4, "ok"), p(2, "gone"), p(8, "locked")]);
    await h.seed([p(16, "held")], "held");
    await h.seed([p(32, "out")], "handedOut");
    await h.seed(
      [p(64, "foreign")],
      "available",
      D.MintUrl.make("https://other.example"),
    );
    const sel = await h.select();
    expect([
      h.checked,
      H.secretsOf(sel.spendable),
      sel.available,
      secs(await h.proofs(), "spent"),
    ]).toEqual([[["ok", "gone", "locked"]], ["ok"], 4, ["gone"]]);

    const hErr = mkSpend({ err: new TypeError("fetch failed") });
    await hErr.seed([p(4, "ok")]);
    expect(
      (await runP(Effect.flip(F.selectSpendableProofs(hErr.ctx))))._tag,
    ).toBe("MintUnreachable");
    expect(secs(await hErr.proofs(), "available")).toEqual(["ok"]);

    const h1 = mkSpend();
    const off1 = await h1.seed([p(4, "a1"), p(8, "b1")]);
    h1.writes.length = 0;
    const out1 = await runP(
      F.settleSwap(
        h1.ctx,
        off1,
        { keep: [p(4, "a1"), p(3, "change")], send: [p(6, "s1")] },
        "settle",
        [handedOut("s1")],
      ),
    );
    const ps1 = await h1.proofs();
    expect([
      h1.writes.length,
      H.secretsOf(out1?.freshKeep ?? []),
      secs(ps1, "handedOut"),
      secs(ps1, "spent"),
    ]).toEqual([1, ["change"], ["s1"], ["b1"]]);

    const h2 = mkSpend();
    const off2 = await h2.seed([p(4, "a1")]);
    expect(
      await runP(
        F.settleSwap(
          h2.ctx,
          off2,
          { keep: [{ ...p(1, "bad"), C: "not-hex" }], send: [p(3, "s1")] },
          "settle",
          [handedOut("s1")],
        ),
      ),
    ).toBeNull();
    expect([
      secs(await h2.proofs(), "available"),
      secs(await h2.proofs(), "handedOut"),
    ]).toEqual([["a1"], ["s1"]]);

    const hl1 = mkSpend();
    await hl1.seed();
    hl1.st.ans = "lose";
    expect(Exit.isFailure(await hl1.swap())).toBe(true);
    expect(await hl1.attempt()).toContain("in-1");
    hl1.writes.length = 0;
    const selL = await hl1.select();
    expect([
      hl1.restores,
      H.secretsOf(selL.spendable),
      hl1.writes.length,
      secs(await hl1.proofs(), "spent"),
    ]).toEqual([
      [
        [1, 1],
        [65, 1],
      ],
      ["keep@65", "send@1"],
      1,
      ["in-1"],
    ]);

    const hl2 = mkSpend();
    await hl2.seed();
    hl2.st.ans = "drop";
    await hl2.swap();
    hl2.spent.add("in-1");
    hl2.signed
      .set(1, p(1, "other-1"))
      .set(65, p(1, "other-2"))
      .set(66, p(4, "other-3"));
    await hl2.select();
    expect([H.secretsOf(await hl2.proofs()), await hl2.attempt()]).toEqual([
      ["in-1"],
      null,
    ]);

    for (const err of [
      new C.MintOperationError(11001, "spent"),
      new C.MintOperationError(11005, "already signed"),
    ]) {
      const hr = mkSpend();
      hr.st.ans = err;
      expect([Exit.isFailure(await hr.swap()), await hr.attempt()]).toEqual([
        true,
        null,
      ]);
    }

    const hs = mkSpend();
    await hs.seed();
    hs.st.ans = { ranThen: new C.MintOperationError(11001, "spent") };
    expect([
      Exit.isFailure(await hs.swap()),
      await hs.attempt(),
      secs(await hs.proofs(), "available"),
    ]).toEqual([true, null, ["keep@65", "send@1"]]);

    for (const err of [
      new C.HttpResponseError("bad json", 200),
      new Error("unblinding failed"),
    ]) {
      const ht = mkSpend();
      await ht.seed();
      ht.st.ans = { ranThen: err };
      await ht.swap();
      expect(await ht.attempt()).toContain("in-1");
      await ht.select();
      expect([
        await ht.attempt(),
        secs(await ht.proofs(), "available"),
      ]).toEqual([null, ["keep@65", "send@1"]]);
    }

    for (const kind of ["pending", "unanswered"] as const) {
      const hp = mkSpend();
      const set = kind === "pending" ? hp.pending : hp.silent;
      await hp.seed();
      hp.st.ans = "lose";
      await hp.swap();
      set.add("in-1");
      hp.st.ans = "answer";
      const other = await hp.swap("in-2");
      assert(Exit.isSuccess(other));
      expect(await hp.attempt()).toContain("in-1");
      expect(secs(await hp.proofs(), "available")).toEqual(["in-1"]);
      set.delete("in-1");
      await hp.select();
      expect([
        H.secretsOf(other.value.send),
        secs(await hp.proofs(), "available"),
      ]).toEqual([["send@66"], ["keep@65", "send@1"]]);
    }
  });
});
