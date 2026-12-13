import * as C from "@cashu/cashu-ts";
import { Context, Effect, Fiber, Layer, Stream, type Duration } from "effect";
import { expect } from "vitest";
import { TestClock } from "effect/testing";
import * as D from "../domain";
import * as Core from "../internal/core";

export const KEYSET_HEX = "009a1f293253e41e";
export const PUBKEY_HEX = "02" + "ab".repeat(32);
export const TEST_MINT = D.MintUrl.make("https://mint.example");
export const SAT = Core.sat;
export const runP = Effect.runPromise;
export const [amt, nn, mUrl, qId, inv, ksId, opId, unix] = [
  D.Amount.make,
  D.NonNegativeAmount.make,
  D.MintUrl.make,
  D.QuoteId.make,
  D.Bolt11Invoice.make,
  D.KeysetId.make,
  D.OperationId.make,
  D.UnixSeconds.make,
];
export const proof = (a: number, secret: string, id = KEYSET_HEX): C.Proof => ({
  id,
  amount: C.Amount.from(a),
  secret,
  C: PUBKEY_HEX,
});
export const encodeV4 = (mint: string, proofs: C.Proof[]) =>
  D.TokenText.make(C.getEncodedToken({ mint, unit: "sat", proofs }));
export const counterKeyOf = (mint: D.MintUrl, id = KEYSET_HEX) =>
  Core.deterministicCounterKey({ mint, unit: SAT, keysetId: ksId(id) });
export const failNet = () => Promise.reject(new TypeError("fetch failed"));
export const failMint = (code: number, msg: string) =>
  Promise.reject(new C.MintOperationError(code, msg));
const nope = () => Promise.reject(new Error("not under test"));
export const fakeMintInfo = (
  stateCheck = true,
  nutsExtra: Record<string, unknown> = {},
) =>
  new C.MintInfo({
    name: "Fake mint",
    pubkey: PUBKEY_HEX,
    version: "Nutshell/0.16.0",
    contact: [],
    nuts: {
      "4": { methods: [], disabled: false },
      "5": { methods: [], disabled: false },
      "7": { supported: stateCheck },
      ...nutsExtra,
    },
  });
const DEF_KEYS = Object.fromEntries(
  Array.from({ length: 20 }, (_, i) => [String(2 ** i), PUBKEY_HEX]),
);
export const feeKeyset = (
  feePpk = 0,
  id = KEYSET_HEX,
  unit = "sat",
  active = true,
) => Object.assign(new C.Keyset(id, unit, active, feePpk), { keys: DEF_KEYS });
export const fakeKeyChain = (
  ks: ReadonlyArray<C.Keyset> = [],
): Core.LoadedWallet["keyChain"] => ({
  getKeysets: () => [...ks],
  ensureKeysetKeys: (id) => {
    const k = ks.find((x) => x.id === id);
    return k ? Promise.resolve(k) : Promise.reject(new Error(`No ks ${id}`));
  },
});
type FakeSwap = (
  a: C.AmountLike,
  ps: C.ProofLike[],
  c?: C.SendConfig,
  o?: C.OutputConfig,
) => Promise<C.SendResponse>;
export interface SwapPlan {
  readonly send: ReadonlyArray<number>;
  readonly keep: ReadonlyArray<number>;
}
export const plannedOutput = (
  a: number,
  id = KEYSET_HEX,
): C.OutputDataLike => ({
  blindedMessage: { amount: C.Amount.from(a), id, B_: "" },
  blindingFactor: 0n,
  secret: new Uint8Array(),
  toProof: () => {
    throw new Error("not under test");
  },
});
const BASE_WALLET: Core.LoadedWallet = {
  keysetId: KEYSET_HEX,
  keyChain: fakeKeyChain(),
  getMintInfo: () => fakeMintInfo(),
  loadMint: nope,
  prepareSwapToReceive: nope,
  completeSwap: nope,
  prepareSwapToSend: nope,
  selectProofsToSend: () => {
    throw new Error("not under test");
  },
  checkProofsStates: nope,
  mint: {
    webSocketConnection: { onClose: () => undefined },
    disconnectWebSocket: () => undefined,
    restore: nope,
  },
  on: { mintQuoteUpdates: nope },
  createMintQuoteBolt11: nope,
  createLockedMintQuote: nope,
  checkMintQuoteBolt11: nope,
  mintProofsBolt11: nope,
  createMeltQuoteBolt11: nope,
  checkMeltQuoteBolt11: nope,
  meltProofsBolt11: nope,
  restore: nope,
  batchRestore: nope,
};
export const fakeWallet = ({
  send,
  swapPlan = { send: [], keep: [] },
  ...over
}: Partial<Core.LoadedWallet> & {
  send?: FakeSwap;
  swapPlan?: SwapPlan;
} = {}): Core.LoadedWallet => {
  const w: Core.LoadedWallet = { ...BASE_WALLET, ...over };
  if (!send || over.prepareSwapToSend) return w;
  const reqs = new WeakMap<C.SwapPreview, Parameters<FakeSwap>>();
  const prev = w.completeSwap;
  return {
    ...w,
    prepareSwapToSend: (...req) => {
      const p: C.SwapPreview = {
        amount: C.Amount.from(0),
        fees: C.Amount.from(0),
        keysetId: w.keysetId,
        inputs: req[1].map((i) => ({ ...i, amount: C.Amount.from(i.amount) })),
        sendOutputs: swapPlan.send.map((a) => plannedOutput(a, w.keysetId)),
        keepOutputs: swapPlan.keep.map((a) => plannedOutput(a, w.keysetId)),
      };
      reqs.set(p, req);
      return Promise.resolve(p);
    },
    completeSwap: (p, pk) => {
      const req = reqs.get(p);
      return req ? send(...req) : prev(p, pk);
    },
  };
};
export type ProofStateName = C.ProofState["state"];
export const answerProofStates =
  (st: (s: string) => ProofStateName = () => "UNSPENT") =>
  (ps: Array<Pick<C.ProofLike, "secret" | "id">>): Promise<C.ProofState[]> =>
    Promise.resolve(
      ps.map((e) => ({
        Y: e.secret ?? "",
        state: st(e.secret ?? ""),
        witness: null,
      })),
    );
export const fakeReceiveSwap = (
  sign: (token: string, counter: number) => Promise<C.Proof[]>,
  outputs = 2,
): Pick<Core.LoadedWallet, "prepareSwapToReceive" | "completeSwap"> => {
  const reqs = new WeakMap<C.SwapPreview, { token: string; counter: number }>();
  return {
    prepareSwapToReceive: (token, _c, out) => {
      const p: C.SwapPreview = {
        amount: C.Amount.from(0),
        fees: C.Amount.from(0),
        keysetId: KEYSET_HEX,
        inputs: [],
        keepOutputs: Array.from({ length: outputs }, () => plannedOutput(1)),
      };
      reqs.set(p, {
        token,
        counter: out?.type === "deterministic" ? out.counter : -1,
      });
      return Promise.resolve(p);
    },
    completeSwap: (p) => {
      const req = reqs.get(p);
      return req
        ? sign(req.token, req.counter).then((keep) => ({ keep, send: [] }))
        : nope();
    },
  };
};
const Q_BASE = {
  request: "lnbc100n1p0test",
  amount: C.Amount.from(100),
  unit: "sat",
  state: "UNPAID" as const,
  expiry: 2_000_000_000,
};
export const mintQuoteRes = (
  over: Partial<C.MintQuoteBolt11Response> = {},
): C.MintQuoteBolt11Response => ({ quote: "mq-1", ...Q_BASE, ...over });
export const meltQuoteRes = (
  over: Partial<C.MeltQuoteBolt11Response> = {},
): C.MeltQuoteBolt11Response => ({
  quote: "melt-1",
  ...Q_BASE,
  fee_reserve: C.Amount.from(2),
  payment_preimage: null,
  ...over,
});
export const recordingInspector = () => {
  const events: Array<D.LinkshuInspectorEvent> = [];
  const service: D.InspectorService = {
    emit: (b) => void events.push(b()),
    events: Stream.empty,
  };
  return { events, service, layer: Layer.succeed(D.Inspector, service) };
};
export interface Storage {
  readonly kv: D.KeyValueStoreService;
  readonly proofs: D.InMemoryProofStore;
  readonly operations: D.OperationStoreService;
}
export const freshStorage = (): Storage => ({
  kv: D.makeInMemoryKeyValueStore(),
  proofs: D.makeInMemoryProofStore(),
  operations: D.makeInMemoryOperationStore(),
});
export const putLegacy = (
  s: Storage,
  prefix: string,
  mint: string,
  qid: string,
  body: Record<string, unknown>,
) =>
  runP(
    s.kv.set(
      prefix + [mint, qid].map(encodeURIComponent).join("."),
      JSON.stringify(body),
    ),
  );
type BaseDeps =
  | Core.WalletInstances
  | D.KeyValueStore
  | D.ProofStore
  | D.OperationStore
  | D.CashuSeed
  | D.Inspector;
type Loader = (
  m: D.MintUrl,
  u: D.CurrencyUnit,
) => Effect.Effect<Core.LoadedWallet, D.MintUnreachable | D.MintRejected>;
type EnvOpts = {
  wallet?: Core.LoadedWallet | undefined;
  wallets?: Readonly<Record<string, Core.LoadedWallet>> | undefined;
  get?: Loader | undefined;
  loadFresh?: Loader | undefined;
  storage?: Storage | undefined;
  seed?: D.Bip39Seed | undefined;
};
export const makeBaseEnv = (opts: EnvOpts) => {
  const storage = opts.storage ?? freshStorage();
  const inspector = recordingInspector();
  const get: Loader =
    opts.get ??
    ((mint) =>
      opts.wallets
        ? opts.wallets[mint]
          ? Effect.succeed(opts.wallets[mint])
          : Effect.fail(new D.MintUnreachable({ mint, detail: null }))
        : opts.wallet
          ? Effect.succeed(opts.wallet)
          : Effect.die("no wallet"));
  const layer = Layer.mergeAll(
    Layer.succeed(
      Core.WalletInstances,
      Core.WalletInstances.of({
        loadFresh: opts.loadFresh ?? (() => Effect.die("unused")),
        get,
      }),
    ),
    Layer.succeed(D.KeyValueStore, storage.kv),
    Layer.succeed(D.ProofStore, storage.proofs),
    Layer.succeed(D.OperationStore, storage.operations),
    D.CashuSeed.fromBytes(opts.seed ?? D.Bip39Seed.make(new Uint8Array(64))),
    inspector.layer,
  );
  return { layer, storage, events: inspector.events, inspector };
};
export const makeRunner = <S>(
  serviceLayer: Layer.Layer<S, never, BaseDeps>,
  opts: EnvOpts,
) => {
  const env = makeBaseEnv(opts);
  const layer = serviceLayer.pipe(Layer.provideMerge(env.layer));
  const run = <A, E>(p: Effect.Effect<A, E, S | BaseDeps>) =>
    runP(p.pipe(Effect.provide(layer)));
  return {
    ...env,
    layer,
    run,
    runErr: <A, E>(p: Effect.Effect<A, E, S | BaseDeps>) => run(Effect.flip(p)),
    runRes: <A, E>(p: Effect.Effect<A, E, S | BaseDeps>) =>
      run(Effect.result(p)),
    seed: (
      mint: string,
      ps: ReadonlyArray<C.Proof>,
      st: D.ProofState = "available",
      op: D.OperationId | null = null,
    ) => {
      const rows = Core.toNewProofs(ps, mUrl(mint), SAT, st, op);
      return rows
        ? runP(env.storage.proofs.write({ insert: rows }))
        : Promise.reject(new Error("malformed"));
    },
    seedOp: (
      kind: D.OperationKind,
      status: D.OperationStatus,
      mint: string,
      tokenText: D.TokenText | null,
      a: number,
      extra: Partial<Parameters<typeof Core.makeNewOperation>[0]> = {},
    ) =>
      runP(
        env.storage.operations.insert(
          Core.makeNewOperation({
            kind,
            status,
            mint: mUrl(mint),
            unit: SAT,
            amount: amt(a),
            createdAt: unix(1_700_000_000),
            tokenText,
            ...extra,
          }),
        ),
      ),
    proofs: () => runP(env.storage.proofs.all),
    ops: () => runP(env.storage.operations.loadAll),
    kvGet: (k: string) => runP(env.storage.kv.get(k)),
    kvSet: (k: string, v: string) => runP(env.storage.kv.set(k, v)),
  };
};
export const makeSvcRunner = <I, S>(
  tag: Context.Key<I, S>,
  serviceLayer: Layer.Layer<I, never, BaseDeps>,
  opts: EnvOpts,
) => {
  const r = makeRunner(serviceLayer, opts);
  return {
    ...r,
    call: <A, E>(fn: (s: S) => Effect.Effect<A, E, BaseDeps>) =>
      r.run(Effect.flatMap(tag, fn)),
    callErr: <A, E>(fn: (s: S) => Effect.Effect<A, E, BaseDeps>) =>
      r.runErr(Effect.flatMap(tag, fn)),
    callRes: <A, E>(fn: (s: S) => Effect.Effect<A, E, BaseDeps>) =>
      r.runRes(Effect.flatMap(tag, fn)),
  };
};
const isInMem = (s: D.ProofStoreService): s is D.InMemoryProofStore =>
  "all" in s;
export const allProofs: Effect.Effect<
  ReadonlyArray<D.StoredProof>,
  never,
  D.ProofStore
> = Effect.flatMap(D.ProofStore, (s) =>
  isInMem(s) ? s.all : Effect.die(new Error("needs in-memory proof store")),
);
export const proofsIn = (ps: ReadonlyArray<D.StoredProof>, st: D.ProofState) =>
  ps.filter((p) => p.state === st);
export const secretsOf = (ps: ReadonlyArray<{ readonly secret: string }>) =>
  ps.map((p) => p.secret).sort();
export const secsIn = (ps: ReadonlyArray<D.StoredProof>, st: D.ProofState) =>
  secretsOf(proofsIn(ps, st));
export const amountIn = (ps: ReadonlyArray<D.StoredProof>, st: D.ProofState) =>
  proofsIn(ps, st).reduce((s, p) => s + p.amount, 0);
export const stateOf = (ps: ReadonlyArray<D.StoredProof>, secret: string) =>
  ps.find((p) => p.secret === secret)?.state;
export const onlyOp = (
  ops: ReadonlyArray<D.StoredOperation>,
  kind: D.OperationKind,
) => {
  const ms = ops.filter((o) => o.kind === kind);
  if (ms.length !== 1 || !ms[0])
    throw new Error(`expected 1 ${kind}, got ${ms.length}`);
  return ms[0];
};
export const settlePromises = Effect.promise(
  () => new Promise<void>((r) => setTimeout(r, 0)),
);
export const runOnTestClock = <A, E, R>(
  p: Effect.Effect<A, E, R>,
  step: Duration.Input,
): Effect.Effect<A, E, R> =>
  Effect.gen(function* () {
    const f = yield* Effect.forkChild(p);
    while (f.pollUnsafe() === undefined) {
      yield* settlePromises;
      yield* TestClock.adjust(step);
    }
    return yield* Fiber.join(f);
  });
export const onClock = <A, E, R>(
  p: Effect.Effect<A, E, R>,
  at?: Duration.Input,
) =>
  (at ? Effect.andThen(TestClock.adjust(at), p) : p).pipe(
    Effect.provide(TestClock.layer()),
  );
export const noSecrets = (
  events: ReadonlyArray<object>,
  ...needles: string[]
) => {
  const s = JSON.stringify(events);
  for (const n of needles) expect(s).not.toContain(n);
};
