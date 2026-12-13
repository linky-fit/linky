import * as C from "@cashu/cashu-ts";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import {
  Clock,
  Context,
  Data,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Result,
  Schedule,
  Schema as S,
  Struct,
} from "effect";
import { DecodedToken, decodeTokenText, encodeToken, Proof } from "../codec";
import * as D from "../domain";

const { gen, fail, succeed, flatMap, map, sync } = Effect;
export const [sat, amt, nonNeg, unix] = [
  D.CurrencyUnit.make("sat"),
  D.Amount.make,
  D.NonNegativeAmount.make,
  D.UnixSeconds.make,
];
export const nowSeconds = map(Clock.currentTimeMillis, (ms) =>
  Math.floor(ms / 1000),
);
export const nowUnix = map(nowSeconds, unix);
export const [decAmt, decNonNeg, decExp, decQuoteId, decInv, decKs] = [
  S.decodeUnknownOption(D.Amount),
  S.decodeUnknownOption(D.NonNegativeAmount),
  S.decodeUnknownOption(D.UnixSeconds),
  S.decodeUnknownOption(D.QuoteId),
  S.decodeUnknownOption(D.Bolt11Invoice),
  S.decodeUnknownOption(D.KeysetId),
];
const [decTok, decProof, decProofs] = [
  S.decodeUnknownOption(DecodedToken),
  S.decodeUnknownOption(Proof),
  S.decodeUnknownOption(S.Array(Proof)),
];
export const optOrNull = Option.getOrNull;
export const tryOr = <T>(fn: () => T, fb: T): T => {
  try {
    return fn();
  } catch {
    return fb;
  }
};
export const shortFunds = (mint: D.MintUrl, req: number, avail: number) =>
  new D.InsufficientFunds({
    mint,
    required: amt(req),
    available: nonNeg(avail),
  });
export const consumedByFee = (mint: D.MintUrl, amount: D.Amount, fee: number) =>
  new D.AmountConsumedByFee({ mint, amount, fee: amt(fee) });
export const cashuAmountToNumber = (v: { toNumber(): number }) =>
  tryOr(() => {
    const n = v.toNumber();
    return Number.isFinite(n) ? n : null;
  }, null);
export const errorMessage = (e: unknown, fb: string): string => {
  if (e instanceof Error) return String(e) || fb;
  if (typeof e === "string") return e || fb;
  const m = typeof e === "object" && e !== null ? Reflect.get(e, "message") : 0;
  return typeof m === "string" && m ? m : fb;
};
export const tryRaw = <A>(fn: () => Promise<A>) =>
  Effect.tryPromise({ try: fn, catch: (e): unknown => e });
export const groupBy = <T, K>(xs: ReadonlyArray<T>, keyOf: (x: T) => K) => {
  const m = new Map<K, T[]>();
  for (const x of xs) {
    const k = keyOf(x);
    const g = m.get(k);
    if (g) g.push(x);
    else m.set(k, [x]);
  }
  return m;
};
export const byMintUnit = (ps: ReadonlyArray<D.StoredProof>) => [
  ...groupBy(ps, (p) => `${p.mint}|${p.unit}`).values(),
];
export const handedOutOf = (
  ps: ReadonlyArray<D.StoredProof>,
  op: Pick<D.StoredOperation, "id">,
) =>
  ps.filter(
    (p) =>
      p.operationId === op.id &&
      (p.state === "handedOut" || p.state === "externalized"),
  );
export const pollUntil = <A, E, R>(
  poll: Effect.Effect<A, E, R>,
  attempts: number,
  interval: Duration.Input,
  until: (v: A) => boolean,
) =>
  Effect.repeat(poll, {
    schedule: Schedule.spaced(interval),
    times: attempts - 1,
    until,
  });
// Mirrors cashu-ts prepareMelt NUT-08 blank output count so counters advance before response.
export const blankOutputCount = (excess: number) => {
  const v = Number.isFinite(excess) && excess > 0 ? Math.trunc(excess) : 0;
  return v <= 0 ? 0 : Math.max(0, Math.ceil(Math.log2(v)) || 1);
};
const plainProof = (p: C.Proof): unknown => ({
  id: p.id,
  amount: p.amount.toNumber(),
  secret: p.secret,
  C: p.C,
});
type EncArgs<P> = {
  readonly mint: D.MintUrl;
  readonly unit: D.CurrencyUnit;
  readonly memo: string | null;
  readonly proofs: ReadonlyArray<P>;
};
const encodeVal = (args: EncArgs<unknown>) => {
  const d = optOrNull(decTok(args));
  return d
    ? {
        tokenText: encodeToken(d),
        proofs: d.proofs,
        amount: amt(totalAmount(d.proofs)),
      }
    : null;
};
export const encodeCashuProofs = (a: EncArgs<C.Proof>) =>
  encodeVal({ ...a, proofs: a.proofs.map(plainProof) });
export const encodeProofs = (a: EncArgs<Proof>) => encodeVal(a);
export const toDomainProofs = (ps: ReadonlyArray<C.Proof>) =>
  optOrNull(decProofs(ps.map(plainProof)));

// Fast blinding via native OpenSSL createECDH (react-native-quick-crypto).
export const SECP256K1_ORDER =
  0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const enc = new TextEncoder();
export interface NativeEcdh {
  setPrivateKey(privateKey: Uint8Array): void;
  getPublicKey(): Uint8Array;
}
export type CreateEcdh = (curveName: string) => NativeEcdh;
const isCreateEcdh = (v: unknown): v is CreateEcdh => typeof v === "function";
const nativeEcdh = (): CreateEcdh | null => {
  const c: unknown = globalThis.crypto;
  const fn: unknown =
    typeof c === "object" && c !== null ? Reflect.get(c, "createECDH") : null;
  return isCreateEcdh(fn) ? fn : null;
};
const toBig = (b: Uint8Array) => BigInt(`0x${bytesToHex(b)}`);
const rand32 = () => globalThis.crypto.getRandomValues(new Uint8Array(32));
export const fastBlindMessage = (
  secret: Uint8Array,
  r?: bigint,
  createEcdh: CreateEcdh | null = nativeEcdh(),
) => {
  if (!createEcdh) return C.blindMessage(secret, r);
  const s = r ?? (toBig(rand32()) % (SECP256K1_ORDER - 1n)) + 1n;
  if (s <= 0n || s >= SECP256K1_ORDER) return C.blindMessage(secret, r);
  const ecdh = createEcdh("secp256k1");
  ecdh.setPrivateKey(hexToBytes(s.toString(16).padStart(64, "0")));
  // Copy into plain Uint8Array so @noble/curves accepts Buffer subclasses.
  return {
    B_: C.hashToCurve(secret).add(
      C.pointFromBytes(Uint8Array.from(ecdh.getPublicKey())),
    ),
    r: s,
    secret,
  };
};
const mkOut = (
  a: C.AmountLike,
  secHex: string,
  r: bigint | undefined,
  id: string,
  e: CreateEcdh | null,
) => {
  const secret = enc.encode(secHex);
  const b = fastBlindMessage(secret, r, e);
  return new C.OutputData(
    { amount: C.Amount.from(a), B_: b.B_.toHex(true), id },
    b.r,
    secret,
  );
};
export const createFastDeterministicOutput = (
  a: C.AmountLike,
  seed: Uint8Array,
  c: number,
  id: string,
  e: CreateEcdh | null = nativeEcdh(),
): C.OutputData => {
  const { secret, blindingFactor } = C.deriveSecretAndBlindingFactor(
    seed,
    id,
    c,
  );
  return mkOut(a, bytesToHex(secret), toBig(blindingFactor), id, e);
};
const fastCreator = (e = nativeEcdh()): C.OutputDataCreator | undefined =>
  !e
    ? undefined
    : {
        createDeterministicData: (a, sd, c, ks, sp) =>
          C.splitAmount(a, ks.keys, sp).map((p, i) =>
            createFastDeterministicOutput(p, sd, c + i, ks.id, e),
          ),
        createSingleDeterministicData: (a, sd, c, id) =>
          createFastDeterministicOutput(a, sd, c, id, e),
        createRandomData: (a, ks, sp) =>
          C.splitAmount(a, ks.keys, sp).map((p) =>
            mkOut(p, bytesToHex(rand32()), undefined, ks.id, e),
          ),
        createSingleRandomData: (a, id) =>
          mkOut(a, bytesToHex(rand32()), undefined, id, e),
        createP2PKData: C.OutputData.createP2PKData,
        createSingleP2PKData: C.OutputData.createSingleP2PKData,
      };
type ProbeFn = (
  start: number,
  count: number,
  ksId: string,
) => Promise<number | null>;
type WalletWithProbe = C.Wallet & { probeLastSignedCounter?: ProbeFn };
const attachProbe = (
  mint: C.Mint,
  base: C.Wallet,
  seed?: Uint8Array,
): WalletWithProbe =>
  !seed || typeof mint.restore !== "function"
    ? base
    : Object.assign(base, {
        probeLastSignedCounter: async (s: number, n: number, id: string) => {
          const outs = Array.from(
            { length: n },
            (_, i) =>
              createFastDeterministicOutput(0, seed, s + i, id).blindedMessage,
          );
          const set = new Set(
            (await mint.restore({ outputs: outs })).outputs.map((x) => x.B_),
          );
          for (let i = n - 1; i >= 0; i -= 1)
            if (outs[i] && set.has(outs[i].B_)) return s + i;
          return null;
        },
      });
export const loadWallet = async (args: {
  Mint: typeof C.Mint;
  Wallet: typeof C.Wallet;
  bip39seed?: Uint8Array;
  mintUrl: string;
  unit?: string | null;
  timeoutMs?: number;
}): Promise<WalletWithProbe> => {
  const [fast, mint, ms, ctrl] = [
    fastCreator(),
    new args.Mint(args.mintUrl),
    args.timeoutMs ?? 15_000,
    new AbortController(),
  ];
  const wallet = attachProbe(
    mint,
    new args.Wallet(mint, {
      ...(args.unit?.trim() ? { unit: args.unit.trim() } : {}),
      ...(args.bip39seed ? { bip39seed: args.bip39seed } : {}),
      ...(fast ? { outputDataCreator: fast } : {}),
    }),
    args.bip39seed,
  );
  const req: unknown = Reflect.get(mint, "_request");
  if (typeof req === "function") {
    const loadReq: C.RequestFn = (o) =>
      Reflect.apply(req, mint, [{ ...o, signal: ctrl.signal }]);
    const [pI, pKs, pK] = [
      mint.getInfo.bind(mint),
      mint.getKeySets.bind(mint),
      mint.getKeys.bind(mint),
    ];
    Object.assign(mint, {
      getInfo: (r?: C.RequestFn) => pI(r ?? loadReq),
      getKeySets: (r?: C.RequestFn) => pKs(r ?? loadReq),
      getKeys: (id?: string, url?: string, r?: C.RequestFn) =>
        pK(id, url, r ?? loadReq),
    });
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const loading = wallet.loadMint();
    loading.catch(() => {});
    await Promise.race([
      loading,
      new Promise<never>((_, rej) => {
        timer = setTimeout(() => {
          const t = Object.assign(
            new Error(`mint load timed out after ${ms} ms`),
            { name: "TimeoutError" },
          );
          ctrl.abort(t);
          rej(t);
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    ctrl.abort();
    for (const k of ["getInfo", "getKeySets", "getKeys"])
      Reflect.deleteProperty(mint, k);
  }
  return wallet;
};
export const SEEN_MINTS = "linkshu.seenMints.";
export const seenMintKey = (m: D.MintUrl) => SEEN_MINTS + encodeURIComponent(m);
export interface LoadedWallet extends Pick<
  C.Wallet,
  | "keysetId"
  | "getMintInfo"
  | "loadMint"
  | "prepareSwapToSend"
  | "selectProofsToSend"
  | "createMintQuoteBolt11"
  | "createLockedMintQuote"
  | "createMeltQuoteBolt11"
  | "checkMeltQuoteBolt11"
  | "meltProofsBolt11"
  | "restore"
  | "batchRestore"
> {
  readonly keyChain: Pick<C.KeyChain, "getKeysets" | "ensureKeysetKeys">;
  prepareSwapToReceive(
    token: string,
    c?: C.ReceiveConfig,
    o?: C.OutputType,
  ): Promise<C.SwapPreview>;
  completeSwap(p: C.SwapPreview, privkey?: string): Promise<C.SendResponse>;
  checkMintQuoteBolt11(quote: string): Promise<C.MintQuoteBolt11Response>;
  mintProofsBolt11(
    a: C.AmountLike,
    q: string,
    c?: C.MintProofsConfig,
    o?: C.OutputType,
  ): Promise<C.Proof[]>;
  checkProofsStates(
    ps: Array<Pick<C.ProofLike, "secret" | "id">>,
  ): Promise<C.ProofState[]>;
  readonly mint: {
    readonly webSocketConnection: Pick<C.WSConnection, "onClose"> | undefined;
    disconnectWebSocket(): void;
    restore(payload: C.PostRestorePayload): Promise<C.PostRestoreResponse>;
  };
  readonly on: Pick<C.Wallet["on"], "mintQuoteUpdates">;
  probeLastSignedCounter?: ProbeFn;
}
export const mintRejected = (mint: D.MintUrl, detail: string) =>
  new D.MintRejected({ mint, code: null, detail });
export const classifyMintError = (
  mint: D.MintUrl,
  e: unknown,
): D.MintUnreachable | D.MintRejected => {
  const detail = errorMessage(e, "unknown mint error");
  if (e instanceof C.MintOperationError)
    return new D.MintRejected({ mint, code: e.code, detail });
  if (e instanceof C.HttpResponseError)
    return e.status >= 500
      ? new D.MintUnreachable({ mint, detail })
      : mintRejected(mint, detail);
  return e instanceof C.NetworkError ||
    e instanceof TypeError ||
    (e instanceof Error &&
      (e.name === "AbortError" || e.name === "TimeoutError"))
    ? new D.MintUnreachable({ mint, detail })
    : mintRejected(mint, detail);
};
export const mintCall = <A>(mint: D.MintUrl, run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (e) => classifyMintError(mint, e) });
export const boundedMintCall =
  (mint: D.MintUrl, duration: Duration.Input, detail: string) =>
  <A, E, R>(eff: Effect.Effect<A, E, R>) =>
    Effect.timeoutOrElse(eff, {
      duration,
      orElse: () => fail(new D.MintUnreachable({ mint, detail })),
    });
export const boundKeysetId = (mint: D.MintUrl, w: LoadedWallet) => {
  const d = decKs(w.keysetId);
  return d._tag === "Some"
    ? succeed(d.value)
    : fail(
        mintRejected(mint, `wallet bound to non-hex keyset id "${w.keysetId}"`),
      );
};
export const scopeOf = (mint: D.MintUrl, w: LoadedWallet, unit = sat) =>
  map(
    boundKeysetId(mint, w),
    (keysetId): CounterScope => ({
      mint,
      unit,
      keysetId,
    }),
  );
export const supportsNut = (w: LoadedWallet, nut: 7 | 11 | 20) =>
  tryOr(() => w.getMintInfo().isSupported(nut).supported, false);
export const decodeWithWallet = (w: LoadedWallet, text: string) =>
  decodeTokenText(
    text,
    w.keyChain.getKeysets().map((k) => k.id),
  ) ?? decodeTokenText(text);
export const collectKnownMints = (
  kv: D.KeyValueStoreService,
  ps: D.ProofStoreService,
  ops: D.OperationStoreService,
): Effect.Effect<ReadonlyArray<D.MintUrl>> =>
  gen(function* () {
    const mints = new Set<D.MintUrl>(
      (yield* ps.loadUnspent).map((p) => p.mint),
    );
    for (const op of yield* ops.loadAll) {
      mints.add(op.mint);
      if (op.sourceMint) mints.add(op.sourceMint);
    }
    for (const k of yield* kv.listKeys(SEEN_MINTS)) {
      const m = D.parseMintUrl((yield* kv.get(k)) ?? "");
      if (m) mints.add(m);
    }
    return [...mints].sort();
  });
// NUT-13 derives secrets without mint URL; reject mints listing another mint's keyset.
export const makeWalletInstances = (
  kv: D.KeyValueStoreService,
  load: (mint: D.MintUrl, unit: D.CurrencyUnit) => Promise<LoadedWallet>,
  oldestByKeysets: D.ProofStoreService["findOldestByKeysets"],
) => {
  const inFlight = new Map<string, Promise<LoadedWallet>>();
  const rejectForeign = (mint: D.MintUrl, w: LoadedWallet) => {
    const ks = w.keyChain
      .getKeysets()
      .flatMap(({ id }) => Option.toArray(decKs(id)));
    const listed = new Set<string>(ks);
    return flatMap(oldestByKeysets(ks), (ps) => {
      const oldest = new Map<string, D.StoredProof>();
      for (const p of ps) {
        const c = oldest.get(p.keysetId);
        if (
          listed.has(p.keysetId) &&
          (!c ||
            p.createdAt < c.createdAt ||
            (p.createdAt === c.createdAt && p.mint < c.mint))
        )
          oldest.set(p.keysetId, p);
      }
      const f = [...oldest.values()].find((p) => p.mint !== mint);
      return f
        ? fail(
            new D.MintRejected({
              mint,
              code: null,
              detail: `its keyset belongs to ${f.mint}`,
              keysetOwner: f.mint,
            }),
          )
        : Effect.void;
    });
  };
  return {
    get: (mint: D.MintUrl, unit: D.CurrencyUnit) =>
      Effect.suspend(() => {
        const key = `${mint}|${unit}`;
        const cached = inFlight.get(key);
        const loading = cached ?? load(mint, unit);
        if (!cached) inFlight.set(key, loading);
        return mintCall(mint, () => loading).pipe(
          Effect.onExit((exit) =>
            Exit.isSuccess(exit)
              ? Effect.void
              : sync(
                  () => inFlight.get(key) === loading && inFlight.delete(key),
                ),
          ),
          Effect.tap((w) => rejectForeign(mint, w)),
          Effect.tap(() =>
            cached ? Effect.void : kv.set(seenMintKey(mint), mint),
          ),
        );
      }),
    loadFresh: (mint: D.MintUrl, unit: D.CurrencyUnit) =>
      mintCall(mint, () => load(mint, unit)),
  };
};
export class WalletInstances extends Context.Service<WalletInstances>()(
  "linkshu/internal/WalletInstances",
  {
    make: gen(function* () {
      const { bip39Seed: bip39seed } = yield* D.CashuSeed;
      return makeWalletInstances(
        yield* D.KeyValueStore,
        (mintUrl, unit) =>
          loadWallet({
            Mint: C.Mint,
            Wallet: C.Wallet,
            mintUrl,
            unit,
            bip39seed,
          }),
        (yield* D.ProofStore).findOldestByKeysets,
      );
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}
export const validationDeps = {
  proofStore: D.ProofStore,
  operationStore: D.OperationStore,
  instances: WalletInstances,
  inspector: D.Inspector.orNoop,
};
export const walletDeps = Effect.all({
  kv: D.KeyValueStore,
  ...validationDeps,
});
export type WalletDeps = Effect.Success<typeof walletDeps>;
export const boundKs = (w: LoadedWallet) =>
  w.keyChain.getKeysets().find((k) => k.id === w.keysetId);
const ppkMap = (w: LoadedWallet) =>
  new Map(w.keyChain.getKeysets().map((k) => [k.id, k.fee]));
const netWorth = (w: LoadedWallet) => {
  const m = ppkMap(w);
  return (p: { readonly id: string; readonly amount: number }) =>
    p.amount - (m.get(p.id) ?? 0) / 1000;
};
const splitLen = (w: LoadedWallet, a: number) => {
  const ks = boundKs(w);
  return ks?.hasKeys
    ? tryOr(() => C.splitAmount(a, ks.keys).length, null)
    : null;
};
export const inputFeeAllowance = (w: LoadedWallet, count: number) => {
  const ppk = boundKs(w)?.fee ?? 0;
  return ppk <= 0 ? 0 : Math.ceil((ppk * count) / 1000);
};
export const inputFeeForProofs = (
  w: LoadedWallet,
  ps: ReadonlyArray<{ readonly id: string }>,
) => {
  const m = ppkMap(w);
  return Math.ceil(ps.reduce((s, p) => s + (m.get(p.id) ?? 0), 0) / 1000);
};
export const proofsWorthSpending = <
  X extends { readonly id: string; readonly amount: number },
>(
  w: LoadedWallet,
  ps: ReadonlyArray<X>,
) => ps.filter((p) => netWorth(w)(p) > 0);
export const selectionInputFee = (
  w: LoadedWallet,
  ps: ReadonlyArray<{ readonly id: string; readonly amount: number }>,
  target: number,
) => {
  const nw = netWorth(w);
  const worthy = ps.filter((p) => nw(p) > 0);
  const cutoff = Math.min(...worthy.map(nw).filter((v) => v >= target));
  return inputFeeForProofs(
    w,
    worthy.filter((p) => nw(p) <= cutoff),
  );
};
export const feeInclusiveTotal = (w: LoadedWallet, amount: number) => {
  const outs = splitLen(w, amount);
  if (outs === null) return amount;
  let fee = inputFeeAllowance(w, outs);
  while (
    inputFeeAllowance(w, outs + (fee === 0 ? 0 : (splitLen(w, fee) ?? 0))) > fee
  )
    fee += 1;
  return amount + fee;
};
export const inputFeeForAmount = (w: LoadedWallet, amount: number) => {
  const c = splitLen(w, amount);
  return c === null ? 0 : inputFeeAllowance(w, c);
};

export class LeaseLockTimeout extends Data.TaggedError("LeaseLockTimeout")<{
  readonly key: string;
}> {}
export interface KeyLeaseOptions {
  readonly ttlMs?: number;
  readonly acquireTimeoutMs?: number;
  readonly pollMs?: number;
}
export const withKeyLease =
  (kv: D.KeyValueStoreService, key: string, opts?: KeyLeaseOptions) =>
  <A, E, R>(
    eff: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E | LeaseLockTimeout, R> => {
    const [ttl, timeout] = [
      opts?.ttlMs ?? 15_000,
      opts?.acquireTimeoutMs ?? 15_000,
    ];
    const attempt: Effect.Effect<D.LeaseId, LeaseLockTimeout> = flatMap(
      kv.tryAcquireLease(key, ttl),
      (l) => (l === null ? new LeaseLockTimeout({ key }) : succeed(l)),
    );
    const acquire =
      timeout <= 0
        ? attempt
        : Effect.retry(
            attempt,
            Schedule.spaced(opts?.pollMs ?? 50).pipe(
              Schedule.upTo({ duration: timeout }),
            ),
          );
    return Effect.acquireUseRelease(
      acquire,
      (lease) =>
        Effect.raceFirst(
          eff,
          kv
            .renewLease(key, lease, ttl)
            .pipe(Effect.delay(Duration.millis(ttl / 3)), Effect.forever),
        ),
      (lease) => kv.releaseLease(key, lease),
    );
  };
export const withMappedLease =
  <T>(
    kv: D.KeyValueStoreService,
    key: string,
    onTimeout: () => T,
    opts?: KeyLeaseOptions,
  ) =>
  <A, E, R>(eff: Effect.Effect<A, E, R>): Effect.Effect<A, E | T, R> =>
    withKeyLease(
      kv,
      key,
      opts,
    )(eff).pipe(Effect.catchTag("LeaseLockTimeout", () => fail(onTimeout())));
export interface CounterScope {
  readonly mint: D.MintUrl;
  readonly unit: D.CurrencyUnit;
  readonly keysetId: D.KeysetId;
}
export const DETERMINISTIC_COUNTER_KEY_PREFIX = "linkshu.detCounter.";
export const COUNTER_LOCK_KEY_PREFIX = "linkshu.detCounterLock.";
export const RESTORE_CURSOR_KEY_PREFIX = "linkshu.restoreCursor.";
export const FEE_PROBE_CACHE_KEY_PREFIX = "linkshu.feeProbe.";
export const FEE_PROBE_CACHE_TTL_SECONDS = 86_400;
export const feeProbeCacheKey = (m: D.MintUrl) =>
  FEE_PROBE_CACHE_KEY_PREFIX + encodeURIComponent(m);
export const scopeSuffix = (s: CounterScope) =>
  [s.mint, s.unit, s.keysetId].map(encodeURIComponent).join(".");
export const deterministicCounterKey = (s: CounterScope) =>
  DETERMINISTIC_COUNTER_KEY_PREFIX + scopeSuffix(s);
export const restoreCursorKey = (s: CounterScope) =>
  RESTORE_CURSOR_KEY_PREFIX + scopeSuffix(s);
export const seenKeysetsPrefix = (m: D.MintUrl, u: D.CurrencyUnit) =>
  `linkshu.seenKeysets.${[m, u].map(encodeURIComponent).join(".")}.`;
export const seenKeysetKey = (
  m: D.MintUrl,
  u: D.CurrencyUnit,
  id: D.KeysetId,
) => seenKeysetsPrefix(m, u) + encodeURIComponent(id);
export const withCounterLock = (
  kv: D.KeyValueStoreService,
  scope: CounterScope,
  opts?: KeyLeaseOptions,
) =>
  withMappedLease(
    kv,
    COUNTER_LOCK_KEY_PREFIX + scopeSuffix(scope),
    () => new D.CounterLockTimeout({ ...scope }),
    opts,
  );
export const readStoredInteger = (
  kv: D.KeyValueStoreService,
  key: string,
  floor: number,
) =>
  map(kv.get(key), (raw) => {
    const v = Number(raw ?? Number.NaN);
    return Number.isFinite(v) && v > floor ? Math.floor(v) : floor;
  });
// Floor 1: cashu-ts treats counter 0 as "auto-assign", ignoring explicit derivation.
export const readCounter = (kv: D.KeyValueStoreService, s: CounterScope) =>
  readStoredInteger(kv, deterministicCounterKey(s), 1);
const bumpInt = (
  kv: D.KeyValueStoreService,
  key: string,
  floor: number,
  target: number,
) =>
  gen(function* () {
    const cur = yield* readStoredInteger(kv, key, floor);
    const next = Math.max(cur, Math.floor(target));
    if (next > cur) yield* kv.set(key, String(next));
    return { cur, next };
  });
export const advanceRestoreCursor = (
  kv: D.KeyValueStoreService,
  s: CounterScope,
  target: number,
) => map(bumpInt(kv, restoreCursorKey(s), 0, target), (r) => r.next);
export const advanceCounterTo = (
  kv: D.KeyValueStoreService,
  inspector: D.InspectorService,
  scope: CounterScope,
  target: number,
  reason: "used" | "collision-recovery" | "restore",
) =>
  map(
    bumpInt(kv, deterministicCounterKey(scope), 1, target),
    ({ cur, next }) => {
      if (next > cur)
        inspector.emit(
          () =>
            new D.CounterAdvanced(
              {
                ...scope,
                from: D.DeterministicCounter.make(cur),
                to: D.DeterministicCounter.make(next),
                reason,
              },
              { disableChecks: true },
            ),
        );
      return next;
    },
  );
const COLLISION_WINDOW = 100;
const mintCode = (e: unknown) =>
  e instanceof C.MintOperationError ? e.code : null;
const lowerMsg = (e: unknown) => errorMessage(e, "").toLowerCase();
// NUT-00 11005 / nutshell 11003; CDK 11008 (duplicate outputs); 11004 (pending orphan rows).
const isSignedOrDup = (e: unknown) =>
  [11003, 11005, 11008].includes(mintCode(e) ?? -1) ||
  /outputs (have )?already (been )?signed|already been signed before|keyset id already signed|duplicate outputs/.test(
    lowerMsg(e),
  );
export const isRecoverableOutputCollision = (e: unknown) =>
  isSignedOrDup(e) ||
  mintCode(e) === 11004 ||
  /outputs? (are|is) pending/.test(lowerMsg(e));
export const isInsufficientBalanceError = (e: unknown) =>
  lowerMsg(e).includes("not enough funds");
export const isTokenAlreadySpentError = (e: unknown) =>
  mintCode(e) === 11001 || lowerMsg(e).includes("already spent");
const yieldLoop = Effect.callback<void>((res) => {
  const t = setTimeout(() => res(Effect.void), 0);
  return sync(() => clearTimeout(t));
});
const probeLastSigned = (
  w: Pick<LoadedWallet, "restore" | "probeLastSignedCounter">,
  start: number,
  keysetId: D.KeysetId,
) =>
  !w.probeLastSignedCounter
    ? Effect.tryPromise(() =>
        w.restore(start, COLLISION_WINDOW, { keysetId }),
      ).pipe(
        map(({ lastCounterWithSignature: n }) =>
          typeof n === "number" && Number.isFinite(n) ? n : null,
        ),
        Effect.orElseSucceed(() => null),
      )
    : gen(function* () {
        const probe = w.probeLastSignedCounter;
        let [cursor, last]: [number, number | null] = [start, null];
        for (let step = 0; step < 20 && probe; step += 1) {
          const found = yield* Effect.tryPromise(() =>
            probe(cursor, COLLISION_WINDOW, keysetId),
          ).pipe(Effect.orElseSucceed(() => null));
          if (found === null) break;
          last = found;
          if (cursor + COLLISION_WINDOW - 1 - found >= 64) break;
          cursor = found + 1;
          yield* yieldLoop;
        }
        return last;
      });
export const recoverFromCollision = (
  ctx: {
    readonly kv: D.KeyValueStoreService;
    readonly inspector: D.InspectorService;
    readonly wallet: Pick<LoadedWallet, "restore" | "probeLastSignedCounter">;
    readonly scope: CounterScope;
    readonly fallbackBump: number;
  },
  counter: number,
  raw: unknown,
) =>
  flatMap(
    isSignedOrDup(raw)
      ? probeLastSigned(ctx.wallet, counter, ctx.scope.keysetId)
      : succeed(null),
    (last) =>
      advanceCounterTo(
        ctx.kv,
        ctx.inspector,
        ctx.scope,
        last === null ? counter + ctx.fallbackBump : last + 1,
        "collision-recovery",
      ),
  );

export const inspectFailureWith =
  (inspector: D.InspectorService, name: string, params: unknown) =>
  <A, E, R>(op: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.tapError(op, (error) =>
      sync(() =>
        inspector.emit(
          () =>
            new D.OperationFailed(
              { name, params, error },
              { disableChecks: true },
            ),
        ),
      ),
    );
export const inspectOp =
  <A>(
    inspector: D.InspectorService,
    name: string,
    params: unknown = {},
    redact?: (r: A) => unknown,
  ) =>
  <E, R>(op: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    op.pipe(
      Effect.tap((r) =>
        sync(() =>
          inspector.emit(
            () =>
              new D.OperationSucceeded(
                { name, params, result: redact ? redact(r) : r },
                { disableChecks: true },
              ),
          ),
        ),
      ),
      inspectFailureWith(inspector, name, params),
    );
export const makeIns =
  (inspector: D.InspectorService, ns: string) =>
  <A = unknown>(
    name: string,
    params: unknown = {},
    redact?: (r: A) => unknown,
  ) =>
    inspectOp<A>(inspector, `${ns}.${name}`, params, redact);
export const redactReceipt = <
  R extends {
    readonly tokenText: D.TokenText;
    readonly proofs?: ReadonlyArray<Proof>;
  },
>(
  r: R,
) => Struct.omit(r, ["tokenText", "proofs"]);
type OpCtx = Pick<WalletDeps, "operationStore" | "inspector">;
type ProofCtx = Pick<WalletDeps, "proofStore" | "inspector">;
type NewOpReq = Pick<
  D.NewOperation,
  "kind" | "status" | "mint" | "unit" | "amount" | "createdAt"
>;
export type CreateOpArgs = Omit<NewOpReq, "unit" | "createdAt"> &
  Partial<Omit<D.NewOperation, "kind" | "status" | "mint" | "amount">>;
export const makeNewOperation = (
  f: NewOpReq & Partial<Omit<D.NewOperation, keyof NewOpReq>>,
) =>
  new D.NewOperation({
    keysetId: null,
    feeReserve: null,
    inputsTotal: null,
    quoteId: null,
    invoice: null,
    sourceMint: null,
    counter: null,
    locked: null,
    expiresAt: null,
    tokenText: null,
    error: null,
    ...f,
  });
const emitOp = (
  ins: D.InspectorService,
  operationId: D.OperationId,
  kind: D.OperationKind,
  from: D.OperationStatus | null,
  to: D.OperationStatus,
  reason: string,
) =>
  ins.emit(
    () =>
      new D.OperationChanged(
        { operationId, kind, from, to, reason },
        { disableChecks: true },
      ),
  );
export const insertOperation = (
  ctx: OpCtx,
  op: D.NewOperation,
  reason: string,
) =>
  Effect.tap(ctx.operationStore.insert(op), (s) =>
    sync(() => emitOp(ctx.inspector, s.id, s.kind, null, s.status, reason)),
  );
export const createOp = (ctx: OpCtx, f: CreateOpArgs, reason: string) =>
  flatMap(nowUnix, (createdAt) =>
    insertOperation(
      ctx,
      makeNewOperation({ unit: sat, createdAt, ...f }),
      reason,
    ),
  );
export const patchOperation = (
  ctx: OpCtx,
  op: Pick<D.StoredOperation, "id" | "kind" | "status">,
  patch: D.OperationPatch,
  reason: string,
) =>
  Effect.tap(ctx.operationStore.update(op.id, patch), () =>
    sync(() => {
      if (patch.status !== undefined && patch.status !== op.status)
        emitOp(ctx.inspector, op.id, op.kind, op.status, patch.status, reason);
    }),
  );
export const totalAmount = (ps: ReadonlyArray<{ readonly amount: number }>) =>
  ps.reduce((s, p) => s + p.amount, 0);
const mkProof = (
  p: Proof,
  mint: D.MintUrl,
  unit: D.CurrencyUnit,
  state: D.ProofState,
  operationId: D.OperationId | null,
  dleq: string | null = null,
) =>
  new D.NewProof({
    mint,
    unit,
    keysetId: p.id,
    amount: p.amount,
    secret: p.secret,
    C: p.C,
    dleq,
    state,
    operationId,
  });
export const toNewProofs = (
  proofs: ReadonlyArray<C.Proof>,
  mint: D.MintUrl,
  unit: D.CurrencyUnit,
  state: D.ProofState,
  opId: D.OperationId | null,
): ReadonlyArray<D.NewProof> | null => {
  const rows: D.NewProof[] = [];
  for (const p of proofs) {
    const d = decProof(plainProof(p));
    if (d._tag === "None") return null;
    rows.push(
      mkProof(
        d.value,
        mint,
        unit,
        state,
        opId,
        p.dleq === undefined ? null : JSON.stringify(p.dleq),
      ),
    );
  }
  return rows;
};
export const domainToNewProofs = (
  ps: ReadonlyArray<Proof>,
  mint: D.MintUrl,
  unit: D.CurrencyUnit,
  state: D.ProofState,
  opId: D.OperationId | null,
) => ps.map((p) => mkProof(p, mint, unit, state, opId));
export const toDomainProof = (p: D.StoredProof) =>
  new Proof({ id: p.keysetId, amount: p.amount, secret: p.secret, C: p.C });
export const knownSecretsOf = (
  store: D.ProofStoreService,
  ps: ReadonlyArray<{ readonly secret: string }>,
) =>
  map(
    store.findBySecrets(ps.map((p) => p.secret)),
    (rows) => new Set(rows.map((r) => r.secret)),
  );
export const filterUnknown = <T extends { readonly secret: string }>(
  store: D.ProofStoreService,
  ps: ReadonlyArray<T>,
) => map(knownSecretsOf(store, ps), (k) => ps.filter((p) => !k.has(p.secret)));
export const availableAt = (
  store: D.ProofStoreService,
  mint: D.MintUrl,
  unit = sat,
) =>
  map(store.loadUnspent, (ps) =>
    ps.filter(
      (p) => p.mint === mint && p.unit === unit && p.state === "available",
    ),
  );
export interface ProofInsert {
  readonly proofs: ReadonlyArray<D.NewProof>;
  readonly reason: string;
}
type ProofMove = {
  readonly proofs: ReadonlyArray<D.StoredProof>;
  readonly state: D.ProofState;
  readonly reason: string;
  readonly operationId?: D.OperationId | null | undefined;
};
const emitProofs = (
  ins: D.InspectorService,
  ps: ReadonlyArray<D.NewProof | D.StoredProof>,
  from: D.ProofState | null,
  to: D.ProofState,
  operationId: D.OperationId | null,
  reason: string,
) => {
  if (!ps[0]) return;
  const { mint } = ps[0];
  ins.emit(
    () =>
      new D.ProofsChanged(
        {
          mint,
          count: ps.length,
          amount: nonNeg(totalAmount(ps)),
          from,
          to,
          operationId,
          reason,
        },
        { disableChecks: true },
      ),
  );
};
export const bookProofs = (
  ctx: ProofCtx,
  inserts: ReadonlyArray<ProofInsert>,
  moves: ReadonlyArray<ProofMove> = [],
) =>
  gen(function* () {
    const insert = inserts.flatMap((i) => i.proofs);
    const update = moves.flatMap(({ proofs, state, operationId }) =>
      proofs.map((p) => ({
        id: p.id,
        patch: operationId === undefined ? { state } : { state, operationId },
      })),
    );
    if (insert.length === 0 && update.length === 0)
      return inserts.map(() => []);
    const stored = yield* ctx.proofStore.write({ insert, update });
    let off = 0;
    const booked = inserts.map(({ proofs, reason }) => {
      const g = stored.slice(off, (off += proofs.length));
      if (g[0])
        emitProofs(
          ctx.inspector,
          g,
          null,
          g[0].state,
          g[0].operationId,
          reason,
        );
      return g;
    });
    for (const { proofs, state, reason, operationId } of moves)
      for (const [from, g] of groupBy(proofs, (p) => p.state))
        emitProofs(
          ctx.inspector,
          g,
          from,
          state,
          operationId === undefined ? (g[0]?.operationId ?? null) : operationId,
          reason,
        );
    return booked;
  });
export const insertProofs = (
  ctx: ProofCtx,
  proofs: ReadonlyArray<D.NewProof>,
  reason: string,
) => map(bookProofs(ctx, [{ proofs, reason }]), ([s]) => s ?? []);
export const setProofState = (
  ctx: ProofCtx,
  proofs: ReadonlyArray<D.StoredProof>,
  state: D.ProofState,
  reason: string,
  operationId?: D.OperationId | null,
) =>
  Effect.asVoid(bookProofs(ctx, [], [{ proofs, state, reason, operationId }]));
export const makeTools = (ctx: OpCtx & ProofCtx, ns: string) => ({
  ins: makeIns(ctx.inspector, ns),
  book: (
    ins: ReadonlyArray<ProofInsert>,
    moves: ReadonlyArray<ProofMove> = [],
  ) => bookProofs(ctx, ins, moves),
  setState: (
    ps: ReadonlyArray<D.StoredProof>,
    state: D.ProofState,
    reason: string,
    opId?: D.OperationId | null,
  ) => setProofState(ctx, ps, state, reason, opId),
  createOp: (f: CreateOpArgs, reason: string) => createOp(ctx, f, reason),
  patchOp: (
    op: Pick<D.StoredOperation, "id" | "kind" | "status">,
    p: D.OperationPatch,
    reason: string,
  ) => patchOperation(ctx, op, p, reason),
});
export interface ProofStateEntry {
  readonly state: string;
}
export type ProofAnswer = "unspent" | "pending" | "spent" | "unknown";
const UNKNOWN: ProofStateEntry = { state: "" };
const stateAt = (st: ReadonlyArray<ProofStateEntry>, i: number) =>
  st[i]?.state.trim().toUpperCase() ?? null;
export const checkProofStates = (
  w: LoadedWallet,
  mint: D.MintUrl,
  ps: ReadonlyArray<Pick<Proof, "secret" | "id">>,
) =>
  ps.length === 0
    ? succeed<ReadonlyArray<ProofStateEntry>>([])
    : Effect.forEach(
        Array.from({ length: Math.ceil(ps.length / 100) }, (_, i) =>
          ps.slice(i * 100, (i + 1) * 100),
        ),
        (ch) =>
          map(
            mintCall(mint, () =>
              w.checkProofsStates(ch.map(({ secret, id }) => ({ secret, id }))),
            ),
            (raw) =>
              Array.from({ length: ch.length }, (_, i) => {
                const e: unknown = Array.isArray(raw) ? raw[i] : null;
                const s: unknown =
                  typeof e === "object" && e !== null
                    ? Reflect.get(e, "state")
                    : null;
                return typeof s === "string" ? { state: s } : UNKNOWN;
              }),
          ),
        { concurrency: 6 },
      ).pipe(map((c) => c.flat()));
export const answerAt = (
  st: ReadonlyArray<ProofStateEntry>,
  i: number,
): ProofAnswer => {
  const r = stateAt(st, i);
  return r === "UNSPENT"
    ? "unspent"
    : r === "PENDING"
      ? "pending"
      : r === "SPENT"
        ? "spent"
        : "unknown";
};
export const spentSecrets = (
  ps: ReadonlyArray<Proof>,
  st: ReadonlyArray<ProofStateEntry>,
) =>
  new Set(ps.filter((_, i) => stateAt(st, i) === "SPENT").map((p) => p.secret));
export const unspentProofs = (
  ps: ReadonlyArray<Proof>,
  st: ReadonlyArray<ProofStateEntry>,
) => ps.filter((_, i) => stateAt(st, i) === "UNSPENT");
export const restoreRange = (
  w: LoadedWallet,
  mint: D.MintUrl,
  start: number,
  count: number,
  keysetId: D.KeysetId,
  errMsg: string,
) =>
  flatMap(
    mintCall(mint, () => w.restore(start, count, { keysetId })),
    (r) => {
      const ps = toDomainProofs(r.proofs);
      return ps
        ? succeed({ raw: r.proofs, proofs: ps })
        : fail(mintRejected(mint, errMsg));
    },
  );
export const unspentFromRestore = (
  proofStore: D.ProofStoreService,
  w: LoadedWallet,
  mint: D.MintUrl,
  ps: ReadonlyArray<Proof>,
) =>
  flatMap(filterUnknown(proofStore, ps), (u) =>
    map(checkProofStates(w, mint, u), (st) => unspentProofs(u, st)),
  );
export interface RestoreBatch {
  readonly proofs: ReadonlyArray<Proof>;
  readonly lastCounterWithSignature: number | null;
}
type MintFailure = D.MintUnreachable | D.MintRejected;
export interface KeysetScanInput {
  readonly restoreFrom: (
    start: number,
  ) => Effect.Effect<RestoreBatch, MintFailure>;
  readonly proofStates: (
    ps: ReadonlyArray<Proof>,
  ) => Effect.Effect<ReadonlyArray<ProofStateEntry>, MintFailure>;
  readonly knownSecrets: (
    ps: ReadonlyArray<Proof>,
  ) => Effect.Effect<ReadonlySet<string>>;
  readonly cursor: number;
  readonly counter: number;
}
export type KeysetScan =
  | {
      readonly status: "ok";
      readonly nextCursor: number | null;
      readonly proofs: ReadonlyArray<Proof>;
    }
  | { readonly status: "unavailable" };
const nextCur = (...pos: ReadonlyArray<number | null>) => {
  const last = Math.max(-1, ...pos.map((p) => p ?? -1).filter(Number.isFinite));
  return last >= 0 ? last + 1 : null;
};
export const scanKeyset = (input: KeysetScanInput): Effect.Effect<KeysetScan> =>
  gen(function* () {
    const spendableOf = (ps: ReadonlyArray<Proof>) =>
      flatMap(input.knownSecrets(ps), (known) => {
        const fresh = ps.filter((p) => !known.has(p.secret));
        return fresh.length === 0
          ? succeed([])
          : input.proofStates(fresh).pipe(
              map((s) => unspentProofs(fresh, s)),
              Effect.orElseSucceed(() => []),
            );
      });
    const start = Math.max(0, Math.max(input.cursor, input.counter) - 4000);
    const win = yield* input.restoreFrom(start);
    let nextCursor = nextCur(win.lastCounterWithSignature);
    let proofs = yield* spendableOf(win.proofs);
    if (proofs.length === 0 && start > 0) {
      const deep = yield* Effect.result(input.restoreFrom(0));
      if (Result.isSuccess(deep)) {
        nextCursor = nextCur(
          win.lastCounterWithSignature,
          deep.success.lastCounterWithSignature,
        );
        proofs = yield* spendableOf(deep.success.proofs);
      }
    }
    return { status: "ok", nextCursor, proofs } satisfies KeysetScan;
  }).pipe(Effect.orElseSucceed((): KeysetScan => ({ status: "unavailable" })));
