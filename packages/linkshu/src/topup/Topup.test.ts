import * as C from "@cashu/cashu-ts";
import { Effect, Layer, type Scope } from "effect";
import { TestClock } from "effect/testing";
import * as D from "../domain";
import { topupRecords } from "../internal/quotes";
import * as H from "../testing/harness";
import {
  PaidQuoteDraft,
  QuoteLockingKey,
  Topup,
  TopupDraft,
  type TopupHandle,
} from "./Topup";

const mint = D.MintUrl.make("https://mint.example");
const sat = D.CurrencyUnit.make("sat");
const cKey = H.counterKeyOf(mint);
const inv = "lnbc160n1pexampleinvoice";
const qid = "quote-1";
const LEGACY = "linkshu.pendingTopup.";
const minted = [H.proof(8, "topup-a"), H.proof(8, "topup-b")];
const lockKey = QuoteLockingKey.make("ab".repeat(32));
const lockPub =
  "0381aaadc8a5e83f4576df823cf22a5b1969cf704a0d5f6f68bd757410c9917aac";
const draft = new TopupDraft({ mint, amount: D.Amount.make(16) });
const now = () => Math.floor(Date.now() / 1000);
type QState = "UNPAID" | "PAID" | "ISSUED";
const qRes = (state: QState, expiry: number | null = null, quote = qid) =>
  H.mintQuoteRes({
    quote,
    request: inv,
    amount: C.Amount.from(16),
    state,
    expiry,
  });
const paidQ = (locked: boolean) =>
  new PaidQuoteDraft({
    quoteId: D.QuoteId.make(qid),
    mint,
    amount: D.Amount.make(16),
    invoice: D.Bolt11Invoice.make(inv),
    expiresAt: null,
    locked,
  });
const mk = (
  a: {
    state?: QState;
    expiry?: number | null;
    nut20?: boolean;
    check?: () => Promise<C.MintQuoteBolt11Response>;
    mintProofs?: (c: number, q: string) => Promise<C.Proof[]>;
    restore?: C.Proof[];
    stateOf?: ((s: string) => H.ProofStateName) | undefined;
    storage?: H.Storage;
  } = {},
) => {
  const counters: number[] = [];
  const configs: Array<C.MintProofsConfig | undefined> = [];
  const restores: Array<{ start: number; count: number }> = [];
  const lockedTo: string[] = [];
  const mints: string[] = [];
  const checked: string[] = [];
  let cur: QState = a.state ?? "PAID";
  const wallet = H.fakeWallet({
    checkProofsStates: H.answerProofStates(a.stateOf),
    ...(a.nut20
      ? {
          getMintInfo: () =>
            H.fakeMintInfo(true, { "20": { supported: true } }),
        }
      : {}),
    createMintQuoteBolt11: async () => qRes("UNPAID", a.expiry ?? null),
    createLockedMintQuote: async (_a, pk) => (
      lockedTo.push(pk),
      { ...qRes("UNPAID", a.expiry ?? null), pubkey: pk }
    ),
    checkMintQuoteBolt11: (q) => (
      checked.push(q),
      a.check ? a.check() : Promise.resolve(qRes(cur, a.expiry ?? null, q))
    ),
    mintProofsBolt11: (_a, q, cfg, out) => {
      const c = out?.type === "deterministic" ? out.counter : -1;
      counters.push(c);
      configs.push(cfg);
      mints.push(q);
      cur = "ISSUED";
      return a.mintProofs ? a.mintProofs(c, q) : Promise.resolve(minted);
    },
    restore: (start, count) => {
      restores.push({ start, count });
      return a.restore
        ? Promise.resolve({ proofs: a.restore, lastCounterWithSignature: 2 })
        : Promise.reject(new Error("no restore"));
    },
  });
  const storage = a.storage ?? H.freshStorage();
  const env = H.makeBaseEnv({ wallet, storage });
  const layer = Topup.layerWithoutDependencies.pipe(
    Layer.provideMerge(env.layer),
  );
  const run = <A, E>(p: Effect.Effect<A, E, Topup | Scope.Scope>) =>
    Effect.runPromise(p.pipe(Effect.scoped, Effect.provide(layer)));
  const runClock = <A, E>(p: Effect.Effect<A, E, Topup | Scope.Scope>) =>
    run(
      Effect.andThen(TestClock.adjust("1000 seconds"), p).pipe(
        Effect.provide(TestClock.layer()),
      ),
    );
  const startEff = (opts?: { lockingKey?: QuoteLockingKey }) =>
    Effect.flatMap(Topup, (t) =>
      Effect.flatMap(t.start(draft, opts), (h) =>
        Effect.map(h.result, (receipt) => ({ quote: h.quote, receipt })),
      ),
    );
  const resumeEff = (opts?: { lockingKey?: QuoteLockingKey }) =>
    Effect.gen(function* () {
      const hs = yield* (yield* Topup).resumePending(opts);
      return { count: hs.length, receipt: hs[0] ? yield* hs[0].result : null };
    });
  return {
    storage,
    events: env.events,
    counters,
    configs,
    restores,
    lockedTo,
    mints,
    checked,
    pay: () => {
      cur = "PAID";
    },
    runClock,
    startEff,
    start: (o?: { lockingKey?: QuoteLockingKey }) => run(startEff(o)),
    startErr: (o?: { lockingKey?: QuoteLockingKey }) =>
      run(Effect.flip(startEff(o))),
    resume: (o?: { lockingKey?: QuoteLockingKey }) => run(resumeEff(o)),
    resumeErr: (o?: { lockingKey?: QuoteLockingKey }) =>
      run(Effect.flip(resumeEff(o))),
    adoptErr: (locked: boolean, o?: { lockingKey?: QuoteLockingKey }) =>
      run(Effect.flip(Effect.flatMap(Topup, (t) => t.adopt(paidQ(locked), o)))),
    proofs: () => Effect.runPromise(storage.proofs.all),
    kvGet: (k: string) => Effect.runPromise(storage.kv.get(k)),
    onlyOp: async () => {
      const ops = (await Effect.runPromise(storage.operations.loadAll)).filter(
        (o) => o.kind === "topup",
      );
      expect(ops).toHaveLength(1);
      assert(ops[0] !== undefined);
      return ops[0];
    },
  };
};
const writePending = (
  s: H.Storage,
  r: {
    counter: number | null;
    expiresAt?: number | null;
    createdAt?: number;
    locked?: boolean;
  },
) =>
  Effect.runPromise(
    topupRecords({
      kv: s.kv,
      operationStore: s.operations,
      inspector: H.recordingInspector().service,
    }).create({
      quoteId: D.QuoteId.make(qid),
      mint,
      unit: sat,
      keysetId: D.KeysetId.make(H.KEYSET_HEX),
      amount: D.Amount.make(16),
      invoice: D.Bolt11Invoice.make(inv),
      expiresAt: r.expiresAt ? D.UnixSeconds.make(r.expiresAt) : null,
      createdAt: D.UnixSeconds.make(r.createdAt ?? now()),
      counter: r.counter,
      locked: r.locked ?? false,
    }),
  );
const legacySet = (
  s: H.Storage,
  mintCounter: number | null,
  createdAt = now(),
) =>
  H.putLegacy(s, LEGACY, mint, qid, {
    quoteId: qid,
    mint,
    unit: "sat",
    keysetId: H.KEYSET_HEX,
    amount: 16,
    invoice: inv,
    expiresAt: null,
    createdAt,
    mintCounter,
  });

describe("Topup", () => {
  it("mints proofs once PAID, reclaims lost mints, and handles issued/pending/dedup restore", async () => {
    const h = mk();
    expect((await h.start()).receipt).toMatchObject({
      amount: 16,
      quoteId: qid,
    });
    expect(await h.proofs()).toHaveLength(2);
    expect(h.counters).toEqual([1]);
    expect(await h.kvGet(cKey)).toBe("65");
    expect(await h.onlyOp()).toMatchObject({ status: "done", counter: 1 });
    const s1 = H.freshStorage();
    expect(
      (await mk({ storage: s1, mintProofs: H.failNet }).startErr())._tag,
    ).toBe("MintUnreachable");
    const h1 = mk({ storage: s1, state: "ISSUED", restore: minted });
    expect((await h1.resume()).receipt?.amount).toBe(16);
    expect(h1.restores).toEqual([{ start: 1, count: 64 }]);
    expect(H.proofsIn(await h1.proofs(), "available")).toHaveLength(2);
    for (const [restore, stateOf, tag, status] of [
      [[], undefined, "QuoteAlreadyIssued", "failed"],
      [minted, () => "PENDING" as const, "MintRejected", "pending"],
    ] as const) {
      const s = H.freshStorage();
      await writePending(s, { counter: 1 });
      const hx = mk({
        storage: s,
        state: "ISSUED",
        restore: [...restore],
        stateOf,
      });
      expect((await hx.resumeErr())._tag).toBe(tag);
      expect((await hx.onlyOp()).status).toBe(status);
    }
    const s4 = H.freshStorage();
    const h4a = mk({ storage: s4 });
    const done = await h4a.start();
    await Effect.runPromise(
      s4.operations.update((await h4a.onlyOp()).id, { status: "pending" }),
    );
    const h4b = mk({ storage: s4, state: "ISSUED", restore: minted });
    expect((await h4b.resume()).receipt?.operationId).toBe(
      done.receipt.operationId,
    );
    expect(await h4b.proofs()).toHaveLength(2);
  });
  it("handles expiry, unreachable polling, NUT-20 locking, adopt, and legacy KV carry-over", async () => {
    const expired = now() - 60;
    const h1 = mk({ state: "UNPAID", expiry: expired });
    expect((await h1.startErr())._tag).toBe("QuoteExpired");
    expect((await h1.onlyOp()).status).toBe("failed");
    const h2 = mk({ state: "UNPAID", expiry: 1010, check: H.failNet });
    const r2 = await h2.runClock(
      H.runOnTestClock(Effect.flip(h2.startEff()), "5 seconds"),
    );
    expect(r2._tag).toBe("MintUnreachable");
    expect((await h2.onlyOp()).status).toBe("pending");
    const s3 = H.freshStorage();
    await writePending(s3, {
      counter: null,
      expiresAt: expired - 3540,
      createdAt: expired - 4140,
    });
    expect((await mk({ storage: s3 }).resume()).receipt?.amount).toBe(16);
    const h4 = mk({ nut20: true });
    expect((await h4.start({ lockingKey: lockKey })).quote.locked).toBe(true);
    expect(h4.lockedTo).toEqual([lockPub]);
    expect(h4.configs).toEqual([{ privkey: lockKey }]);
    expect(JSON.stringify(h4.events)).not.toContain(lockKey);
    expect((await mk({ state: "ISSUED" }).adoptErr(false))._tag).toBe(
      "QuoteAlreadyIssued",
    );
    const s6 = H.freshStorage();
    await mk({ storage: s6, mintProofs: H.failNet }).adoptErr(true, {
      lockingKey: lockKey,
    });
    expect((await mk({ storage: s6 }).resumeErr())._tag).toBe("MintRejected");
    const h6 = mk({ storage: s6 });
    expect((await h6.resume({ lockingKey: lockKey })).receipt?.amount).toBe(16);
    expect(h6.configs).toEqual([{ privkey: lockKey }]);
    const s7 = H.freshStorage();
    await legacySet(s7, 1);
    const h7 = mk({ storage: s7, state: "ISSUED", restore: minted });
    expect((await h7.resume()).receipt?.amount).toBe(16);
    expect(await Effect.runPromise(s7.kv.listKeys(LEGACY))).toEqual([]);
  });
  it("deduplicates watchers, ignores legacy carry-over for done ops, and guards adopt", async () => {
    const finish = (hs: ReadonlyArray<TopupHandle>) =>
      H.runOnTestClock(
        Effect.forEach(hs, (h) => Effect.exit(h.result)),
        "5 seconds",
      );
    const s1 = H.freshStorage();
    await writePending(s1, { counter: null, createdAt: 1000 });
    const f1 = mk({ storage: s1, state: "UNPAID" });
    const n1 = await f1.runClock(
      Effect.gen(function* () {
        const t = yield* Topup;
        const c = yield* Effect.all([t.resumePending(), t.resumePending()], {
          concurrency: "unbounded",
        });
        yield* H.settlePromises;
        yield* TestClock.adjust("5 seconds");
        const later = yield* t.resumePending();
        f1.pay();
        const hs = [...c, later].flat();
        yield* finish(hs);
        return hs.length;
      }),
    );
    expect([n1, f1.mints]).toEqual([1, [qid]]);
    const s2 = H.freshStorage();
    const done = await writePending(s2, { counter: 1, createdAt: 1000 });
    await Effect.runPromise(s2.operations.update(done.id, { status: "done" }));
    await legacySet(s2, null, 1000);
    const f2 = mk({ storage: s2, state: "UNPAID" });
    const n2 = await f2.runClock(
      Effect.map(
        Effect.flatMap(Topup, (t) => t.resumePending()),
        (h) => h.length,
      ),
    );
    expect([n2, f2.checked]).toEqual([0, []]);
    const s3 = H.freshStorage();
    await writePending(s3, { counter: null, createdAt: 1000 });
    const f3 = mk({ storage: s3, state: "UNPAID" });
    const r3 = await f3.runClock(
      Effect.gen(function* () {
        const t = yield* Topup;
        const w = yield* t.resumePending();
        yield* H.settlePromises;
        const before = f3.checked.length;
        f3.pay();
        const adopted = yield* Effect.flip(t.adopt(paidQ(false)));
        const delta = f3.checked.length - before;
        yield* finish(w);
        return { adopted, delta };
      }),
    );
    expect(r3.adopted._tag).toBe("QuoteInProgress");
    expect(r3.delta).toBe(0);
    expect(f3.mints).toEqual([qid]);
  });
});
