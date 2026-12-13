import { getPubKeyFromPrivKey, pointFromHex } from "@cashu/cashu-ts";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { bech32 } from "@scure/base";
import {
  Clock,
  Context,
  Effect,
  Layer,
  Option,
  Queue,
  Schema as S,
  Stream,
  type Cause,
} from "effect";

const NonEmpty = S.Trimmed.check(S.isNonEmpty());
const HexBytes = S.String.check(S.isPattern(/^(?:[0-9a-f]{2})+$/i));
const PosInt = S.Int.check(S.isGreaterThan(0));
const PosNum = S.Finite.check(S.isGreaterThan(0));
const isHttpUrl = (v: string) => {
  try {
    const u = new URL(v);
    return (
      (u.protocol === "http:" || u.protocol === "https:") &&
      u.hostname.length > 0
    );
  } catch {
    return false;
  }
};
/** Normalized mint URL without a trailing slash; produce via `parseMintUrl`. */
export const MintUrl = NonEmpty.pipe(
  S.check(
    S.makeFilter(isHttpUrl, {
      description: "an http:// or https:// url with a host",
    }),
    S.makeFilter((v: string) => !v.endsWith("/"), {
      description: "a normalized mint url without a trailing slash",
    }),
  ),
  S.brand("MintUrl"),
);
export type MintUrl = typeof MintUrl.Type;
export const CurrencyUnit = NonEmpty.pipe(S.brand("CurrencyUnit"));
export type CurrencyUnit = typeof CurrencyUnit.Type;
export const KeysetId = HexBytes.pipe(S.brand("KeysetId"));
export type KeysetId = typeof KeysetId.Type;
export const TokenText = NonEmpty.pipe(
  S.check(S.isStartingWith("cashu")),
  S.brand("TokenText"),
);
export type TokenText = typeof TokenText.Type;
export const Bolt11Invoice = NonEmpty.pipe(
  S.check(
    S.makeFilter((v: string) => v.toLowerCase().startsWith("ln"), {
      description: "a bolt11 lightning invoice",
    }),
  ),
  S.brand("Bolt11Invoice"),
);
export type Bolt11Invoice = typeof Bolt11Invoice.Type;
export const Amount = PosInt.pipe(S.brand("Amount"));
export type Amount = typeof Amount.Type;
export const NonNegativeAmount = S.Natural.pipe(S.brand("NonNegativeAmount"));
export type NonNegativeAmount = typeof NonNegativeAmount.Type;
export const QuoteId = NonEmpty.pipe(S.brand("QuoteId"));
export type QuoteId = typeof QuoteId.Type;
export const ProofId = NonEmpty.pipe(S.brand("ProofId"));
export type ProofId = typeof ProofId.Type;
export const OperationId = NonEmpty.pipe(S.brand("OperationId"));
export type OperationId = typeof OperationId.Type;
export const EnvelopeKey = NonEmpty.pipe(S.brand("EnvelopeKey"));
export type EnvelopeKey = typeof EnvelopeKey.Type;
export const DeterministicCounter = S.Natural.pipe(
  S.brand("DeterministicCounter"),
);
export type DeterministicCounter = typeof DeterministicCounter.Type;
export const UnixSeconds = PosInt.pipe(S.brand("UnixSeconds"));
export type UnixSeconds = typeof UnixSeconds.Type;
export const Bip39Seed = S.Uint8Array.pipe(
  S.check(
    S.makeFilter((b: Uint8Array) => b.length === 64, {
      description: "a 64-byte bip39 seed",
    }),
  ),
  S.brand("Bip39Seed"),
);
export type Bip39Seed = typeof Bip39Seed.Type;
const decMint = S.decodeUnknownOption(MintUrl);
/** Normalizes (trim, strip trailing slashes) and validates a mint URL. */
export const parseMintUrl = (v: string) =>
  Option.getOrNull(decMint(v.trim().replace(/\/+$/, "")));
const isCurvePt = (hex: string) => {
  try {
    pointFromHex(hex);
    return true;
  } catch {
    return false;
  }
};
/** Compressed secp256k1 pubkey (02/03 + 64 hex) validated on the curve. */
export const P2pkPubkey = S.String.pipe(
  S.check(
    S.isPattern(/^0[23][0-9a-f]{64}$/),
    S.makeFilter(isCurvePt, { description: "a point on secp256k1" }),
  ),
  S.brand("P2pkPubkey"),
);
export type P2pkPubkey = typeof P2pkPubkey.Type;
/** Hex secp256k1 secret that signs for P2PK-locked proofs; never persisted. */
export const P2pkUnlockingKey = S.String.pipe(
  S.check(S.isPattern(/^[0-9a-f]{64}$/)),
  S.brand("P2pkUnlockingKey"),
);
export type P2pkUnlockingKey = typeof P2pkUnlockingKey.Type;
const decPk = S.decodeUnknownOption(P2pkPubkey);
/** Parses compressed hex, x-only hex, or `npub` into a compressed secp256k1 pubkey. */
export const parseP2pkPubkey = (raw: string): P2pkPubkey | null => {
  const v = raw
    .trim()
    .toLowerCase()
    .replace(/^nostr:/, "");
  let hex: string | null = v;
  if (v.startsWith("npub1")) {
    const d = bech32.decodeUnsafe(v, 90);
    const b = d?.prefix === "npub" ? bech32.fromWordsUnsafe(d.words) : null;
    hex = b instanceof Uint8Array && b.length === 32 ? bytesToHex(b) : null;
  }
  return hex === null
    ? null
    : Option.getOrNull(decPk(/^[0-9a-f]{64}$/.test(hex) ? `02${hex}` : hex));
};
/** The compressed pubkey proofs locked to `key` name. */
export const p2pkPubkeyOf = (key: P2pkUnlockingKey) =>
  P2pkPubkey.make(bytesToHex(getPubKeyFromPrivKey(hexToBytes(key))));

const mOnly = { mint: MintUrl };
const mQuote = { quoteId: QuoteId, mint: MintUrl };
const mEnv = { mint: MintUrl, key: EnvelopeKey };
const nullStr = S.NullOr(S.String);
export class TokenParseFailed extends S.TaggedError<TokenParseFailed>()(
  "TokenParseFailed",
  {
    reason: S.Literals([
      "empty",
      "no-token-found",
      "undecodable",
      "no-proofs",
      "multiple-mints",
    ]),
    detail: nullStr,
  },
) {}
export class TokenAlreadyKnown extends S.TaggedError<TokenAlreadyKnown>()(
  "TokenAlreadyKnown",
  {
    operationId: S.NullOr(OperationId),
    receivedAmount: S.optionalKey(Amount),
  },
) {}
export class TokenAlreadySpent extends S.TaggedError<TokenAlreadySpent>()(
  "TokenAlreadySpent",
  mOnly,
) {}
/** Transient mint failure; retrying later may succeed. */
export class MintUnreachable extends S.TaggedError<MintUnreachable>()(
  "MintUnreachable",
  { mint: MintUrl, detail: nullStr },
) {}
/** Fresh receive deferred under a `deferredReceive` operation until the mint answers. */
export class ReceiveDeferred extends S.TaggedError<ReceiveDeferred>()(
  "ReceiveDeferred",
  { mint: MintUrl, operationId: OperationId, amount: Amount },
) {}
/** Definitive protocol rejection by the mint. */
export class MintRejected extends S.TaggedError<MintRejected>()(
  "MintRejected",
  {
    mint: MintUrl,
    code: S.NullOr(S.Int),
    detail: S.String,
    keysetOwner: S.optional(MintUrl),
  },
) {}
export class InsufficientFunds extends S.TaggedError<InsufficientFunds>()(
  "InsufficientFunds",
  { mint: MintUrl, required: Amount, available: NonNegativeAmount },
) {}
export class AmountConsumedByFee extends S.TaggedError<AmountConsumedByFee>()(
  "AmountConsumedByFee",
  { mint: MintUrl, amount: Amount, fee: Amount },
) {}
export class TokenLocked extends S.TaggedError<TokenLocked>()("TokenLocked", {
  mint: MintUrl,
  pubkeys: S.Array(S.String),
}) {}
export class LockingUnsupported extends S.TaggedError<LockingUnsupported>()(
  "LockingUnsupported",
  mOnly,
) {}
export class QuoteExpired extends S.TaggedError<QuoteExpired>()(
  "QuoteExpired",
  mQuote,
) {}
export class PaymentFailed extends S.TaggedError<PaymentFailed>()(
  "PaymentFailed",
  { mint: MintUrl, quoteId: QuoteId, detail: nullStr },
) {}
export class MaxTotalExceeded extends S.TaggedError<MaxTotalExceeded>()(
  "MaxTotalExceeded",
  { mint: MintUrl, total: Amount, maxTotal: Amount },
) {}
export class PaymentPending extends S.TaggedError<PaymentPending>()(
  "PaymentPending",
  { mint: MintUrl, quoteId: QuoteId, operationId: OperationId, amount: Amount },
) {}
export class QuoteAlreadyIssued extends S.TaggedError<QuoteAlreadyIssued>()(
  "QuoteAlreadyIssued",
  mQuote,
) {}
export class QuoteInProgress extends S.TaggedError<QuoteInProgress>()(
  "QuoteInProgress",
  mQuote,
) {}
export class CounterLockTimeout extends S.TaggedError<CounterLockTimeout>()(
  "CounterLockTimeout",
  { mint: MintUrl, unit: CurrencyUnit, keysetId: S.NullOr(KeysetId) },
) {}
export class MintInUse extends S.TaggedError<MintInUse>()("MintInUse", {
  mint: MintUrl,
  proofCount: S.Natural,
  deferredReceiveCount: S.Natural,
}) {}
export class EnvelopeBusy extends S.TaggedError<EnvelopeBusy>()(
  "EnvelopeBusy",
  mEnv,
) {}
export class EnvelopeNotFound extends S.TaggedError<EnvelopeNotFound>()(
  "EnvelopeNotFound",
  mEnv,
) {}
export class OperationNotFound extends S.TaggedError<OperationNotFound>()(
  "OperationNotFound",
  { operationId: OperationId },
) {}

/** Deterministic store id hash; never exposes raw secrets or token text. */
export const deriveStoreId = (key: string) =>
  bytesToHex(sha256(new TextEncoder().encode(key))).slice(0, 32);
export interface CashuSeedService {
  readonly bip39Seed: Bip39Seed;
}
/** Raw 64-byte BIP-39 seed; linkshu is the trust boundary for deterministic derivations. */
export class CashuSeed extends Context.Service<CashuSeed, CashuSeedService>()(
  "linkshu/CashuSeed",
) {
  static fromBytes(bip39Seed: Bip39Seed): Layer.Layer<CashuSeed> {
    return Layer.succeed(CashuSeed, { bip39Seed });
  }
}
/** Opaque proof of lease ownership; only its issuer can renew or release it. */
export const LeaseId = NonEmpty.pipe(S.brand("LeaseId"));
export type LeaseId = typeof LeaseId.Type;
export interface KeyValueStoreService {
  readonly get: (key: string) => Effect.Effect<string | null>;
  readonly set: (key: string, value: string) => Effect.Effect<void>;
  readonly remove: (key: string) => Effect.Effect<void>;
  readonly listKeys: (prefix: string) => Effect.Effect<ReadonlyArray<string>>;
  readonly tryAcquireLease: (
    key: string,
    ttlMs: number,
  ) => Effect.Effect<LeaseId | null>;
  readonly renewLease: (
    key: string,
    lease: LeaseId,
    ttlMs: number,
  ) => Effect.Effect<void>;
  readonly releaseLease: (key: string, lease: LeaseId) => Effect.Effect<void>;
}
export class KeyValueStore extends Context.Service<
  KeyValueStore,
  KeyValueStoreService
>()("linkshu/KeyValueStore") {}
export const makeInMemoryKeyValueStore = (): KeyValueStoreService => {
  const vals = new Map<string, string>();
  const leases = new Map<string, { lease: LeaseId; expiresAt: number }>();
  return {
    get: (k) => Effect.sync(() => vals.get(k) ?? null),
    set: (k, v) => Effect.sync(() => void vals.set(k, v)),
    remove: (k) => Effect.sync(() => void vals.delete(k)),
    listKeys: (p) =>
      Effect.sync(() => [...vals.keys()].filter((k) => k.startsWith(p))),
    tryAcquireLease: (k, ttl) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        if ((leases.get(k)?.expiresAt ?? 0) > now) return null;
        const lease = LeaseId.make(crypto.randomUUID());
        leases.set(k, { lease, expiresAt: now + ttl });
        return lease;
      }),
    renewLease: (k, lease, ttl) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        if (leases.get(k)?.lease === lease)
          leases.set(k, { lease, expiresAt: now + ttl });
      }),
    releaseLease: (k, lease) =>
      Effect.sync(
        () => void (leases.get(k)?.lease === lease && leases.delete(k)),
      ),
  };
};
export const inMemoryKeyValueStore: Layer.Layer<KeyValueStore> = Layer.sync(
  KeyValueStore,
  makeInMemoryKeyValueStore,
);
export const OperationKind = S.Literals([
  "melt",
  "topup",
  "autoswap",
  "send",
  "receive",
  "deferredReceive",
  "envelope",
]);
export type OperationKind = typeof OperationKind.Type;
export const OperationStatus = S.Literals([
  "pending",
  "paid",
  "unpaid",
  "done",
  "failed",
  "issued",
  "externalized",
  "returned",
]);
export type OperationStatus = typeof OperationStatus.Type;
const opFields = {
  kind: OperationKind,
  status: OperationStatus,
  mint: MintUrl,
  unit: CurrencyUnit,
  keysetId: S.NullOr(KeysetId),
  amount: Amount,
  feeReserve: S.NullOr(NonNegativeAmount),
  inputsTotal: S.NullOr(Amount),
  quoteId: S.NullOr(QuoteId),
  invoice: S.NullOr(Bolt11Invoice),
  sourceMint: S.NullOr(MintUrl),
  counter: S.NullOr(S.Natural),
  locked: S.NullOr(S.Boolean),
  expiresAt: S.NullOr(UnixSeconds),
  createdAt: UnixSeconds,
  tokenText: S.NullOr(TokenText),
  error: nullStr,
};
export class StoredOperation extends S.Class<StoredOperation>(
  "StoredOperation",
)({ id: OperationId, ...opFields }) {}
export class NewOperation extends S.Class<NewOperation>("NewOperation")(
  opFields,
) {}
export interface OperationPatch {
  readonly status?: OperationStatus;
  readonly keysetId?: KeysetId;
  readonly counter?: number;
  readonly error?: string | null;
}
/** Natural key an operation id derives from. */
export const operationKeyOf = (
  op: Pick<NewOperation, "kind" | "mint" | "quoteId" | "tokenText">,
) =>
  op.quoteId === null && op.tokenText !== null
    ? `${op.kind}|${op.tokenText}`
    : `${op.kind}|${op.mint}|${op.quoteId ?? ""}`;
export interface OperationStoreService {
  readonly insert: (operation: NewOperation) => Effect.Effect<StoredOperation>;
  readonly update: (
    id: OperationId,
    patch: OperationPatch,
  ) => Effect.Effect<void>;
  readonly loadAll: Effect.Effect<ReadonlyArray<StoredOperation>>;
}
export class OperationStore extends Context.Service<
  OperationStore,
  OperationStoreService
>()("linkshu/OperationStore") {}
export const applyOperationPatch = (op: StoredOperation, p: OperationPatch) =>
  new StoredOperation({
    ...op,
    status: p.status ?? op.status,
    keysetId: p.keysetId ?? op.keysetId,
    counter: p.counter ?? op.counter,
    error: p.error !== undefined ? p.error : op.error,
  });
export const makeInMemoryOperationStore = (): OperationStoreService => {
  const ops = new Map<OperationId, StoredOperation>();
  return {
    insert: (op) =>
      Effect.sync(() => {
        const id = OperationId.make(deriveStoreId(operationKeyOf(op)));
        const stored = new StoredOperation({ ...op, id });
        ops.set(id, stored);
        return stored;
      }),
    update: (id, p) =>
      Effect.sync(() => {
        const cur = ops.get(id);
        if (cur) ops.set(id, applyOperationPatch(cur, p));
      }),
    loadAll: Effect.sync(() => [...ops.values()]),
  };
};
export const inMemoryOperationStore: Layer.Layer<OperationStore> = Layer.sync(
  OperationStore,
  makeInMemoryOperationStore,
);
export const ProofState = S.Literals([
  "available",
  "held",
  "handedOut",
  "externalized",
  "spent",
]);
export type ProofState = typeof ProofState.Type;
const proofFields = {
  mint: MintUrl,
  unit: CurrencyUnit,
  keysetId: KeysetId,
  amount: Amount,
  secret: S.NonEmptyString,
  C: HexBytes,
  dleq: nullStr,
  state: ProofState,
  operationId: S.NullOr(OperationId),
};
export class StoredProof extends S.Class<StoredProof>("StoredProof")({
  id: ProofId,
  ...proofFields,
  createdAt: UnixSeconds,
}) {}
export class NewProof extends S.Class<NewProof>("NewProof")(proofFields) {}
export interface ProofPatch {
  readonly state?: ProofState;
  readonly operationId?: OperationId | null;
}
export interface ProofUpdate {
  readonly id: ProofId;
  readonly patch: ProofPatch;
}
export interface ProofWrite {
  readonly insert?: ReadonlyArray<NewProof>;
  readonly update?: ReadonlyArray<ProofUpdate>;
}
export interface ProofStoreService {
  readonly write: (
    batch: ProofWrite,
  ) => Effect.Effect<ReadonlyArray<StoredProof>>;
  readonly loadUnspent: Effect.Effect<ReadonlyArray<StoredProof>>;
  readonly findBySecrets: (
    secrets: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyArray<StoredProof>>;
  readonly findByOperation: (
    operationId: OperationId,
  ) => Effect.Effect<ReadonlyArray<StoredProof>>;
  readonly findOldestByKeysets: (
    keysetIds: ReadonlyArray<KeysetId>,
  ) => Effect.Effect<ReadonlyArray<StoredProof>>;
}
export class ProofStore extends Context.Service<
  ProofStore,
  ProofStoreService
>()("linkshu/ProofStore") {}
export const applyProofWrite = (
  rows: Map<ProofId, StoredProof>,
  batch: ProofWrite,
  now: UnixSeconds,
): ReadonlyArray<StoredProof> => {
  const stored = (batch.insert ?? []).map((p) => {
    const id = ProofId.make(deriveStoreId(p.secret));
    const row = new StoredProof({
      ...p,
      id,
      createdAt: rows.get(id)?.createdAt ?? now,
    });
    rows.set(id, row);
    return row;
  });
  for (const { id, patch } of batch.update ?? []) {
    const cur = rows.get(id);
    if (cur)
      rows.set(
        id,
        new StoredProof({
          ...cur,
          state: patch.state ?? cur.state,
          operationId:
            patch.operationId !== undefined
              ? patch.operationId
              : cur.operationId,
        }),
      );
  }
  return stored;
};
type ProofReads = Pick<
  ProofStoreService,
  "loadUnspent" | "findBySecrets" | "findByOperation" | "findOldestByKeysets"
>;
export const proofReadsOf = (
  loadAll: Effect.Effect<ReadonlyArray<StoredProof>>,
): ProofReads => {
  const filter = (keep: (p: StoredProof) => boolean) =>
    Effect.map(loadAll, (ps) => ps.filter(keep));
  return {
    loadUnspent: filter((p) => p.state !== "spent"),
    findBySecrets: (ss) => {
      const w = new Set(ss);
      return filter((p) => w.has(p.secret));
    },
    findByOperation: (id) => filter((p) => p.operationId === id),
    findOldestByKeysets: (ks) => {
      const w = new Set<string>(ks);
      return Effect.map(loadAll, (ps) => {
        const oldest = new Map<string, StoredProof>();
        for (const p of ps) {
          const cur = oldest.get(p.keysetId);
          if (
            w.has(p.keysetId) &&
            (!cur ||
              p.createdAt < cur.createdAt ||
              (p.createdAt === cur.createdAt && p.mint < cur.mint))
          )
            oldest.set(p.keysetId, p);
        }
        return [...oldest.values()];
      });
    },
  };
};
export interface InMemoryProofStore extends ProofStoreService {
  readonly all: Effect.Effect<ReadonlyArray<StoredProof>>;
}
export const makeInMemoryProofStore = (): InMemoryProofStore => {
  const proofs = new Map<ProofId, StoredProof>();
  const all = Effect.sync(() => [...proofs.values()]);
  return {
    write: (b) =>
      Effect.map(Clock.currentTimeMillis, (ms) =>
        applyProofWrite(proofs, b, UnixSeconds.make(Math.floor(ms / 1000))),
      ),
    ...proofReadsOf(all),
    all,
  };
};
export const inMemoryProofStore: Layer.Layer<ProofStore> = Layer.sync(
  ProofStore,
  makeInMemoryProofStore,
);

const opEvent = { name: S.String, params: S.Unknown };
export class OperationSucceeded extends S.TaggedClass<OperationSucceeded>()(
  "OperationSucceeded",
  { ...opEvent, result: S.Unknown },
) {}
export class OperationFailed extends S.TaggedClass<OperationFailed>()(
  "OperationFailed",
  { ...opEvent, error: S.Unknown },
) {}
export class ProofsChanged extends S.TaggedClass<ProofsChanged>()(
  "ProofsChanged",
  {
    mint: MintUrl,
    count: S.Int,
    amount: NonNegativeAmount,
    from: S.NullOr(ProofState),
    to: ProofState,
    operationId: S.NullOr(OperationId),
    reason: S.String,
  },
) {}
export class OperationChanged extends S.TaggedClass<OperationChanged>()(
  "OperationChanged",
  {
    operationId: OperationId,
    kind: OperationKind,
    from: S.NullOr(OperationStatus),
    to: OperationStatus,
    reason: S.String,
  },
) {}
export class CounterAdvanced extends S.TaggedClass<CounterAdvanced>()(
  "CounterAdvanced",
  {
    mint: MintUrl,
    unit: CurrencyUnit,
    keysetId: KeysetId,
    from: DeterministicCounter,
    to: DeterministicCounter,
    reason: S.Literals(["used", "collision-recovery", "restore"]),
  },
) {}
export class QuoteStateChanged extends S.TaggedClass<QuoteStateChanged>()(
  "QuoteStateChanged",
  {
    flow: S.Literals(["topup", "autoswap", "melt"]),
    quoteId: QuoteId,
    mint: MintUrl,
    state: S.String,
    via: S.optional(S.Literals(["poll", "subscription"])),
  },
) {}
export class LightningFeeProbed extends S.TaggedClass<LightningFeeProbed>()(
  "LightningFeeProbed",
  {
    mint: MintUrl,
    probeMint: MintUrl,
    meltQuoteId: QuoteId,
    mintQuoteId: QuoteId,
    amount: Amount,
    feeReserve: NonNegativeAmount,
    percent: S.Number,
  },
) {}
export const LinkshuInspectorEvent = S.Union([
  OperationSucceeded,
  OperationFailed,
  ProofsChanged,
  OperationChanged,
  CounterAdvanced,
  QuoteStateChanged,
  LightningFeeProbed,
]);
export type LinkshuInspectorEvent = typeof LinkshuInspectorEvent.Type;
export interface InspectorService {
  readonly emit: (build: () => LinkshuInspectorEvent) => void;
  readonly events: Stream.Stream<LinkshuInspectorEvent>;
}
const noopInspector: InspectorService = {
  emit: () => {},
  events: Stream.empty,
};
/** Optional diagnostics bus; services default to `Inspector.orNoop`. */
export class Inspector extends Context.Service<Inspector, InspectorService>()(
  "linkshu/Inspector",
) {
  static readonly live: Layer.Layer<Inspector> = Layer.effect(
    Inspector,
    Effect.map(
      Effect.acquireRelease(
        Queue.sliding<LinkshuInspectorEvent, Cause.Done>(1024),
        (q) => Effect.andThen(Queue.end(q), Queue.shutdown(q)),
      ),
      (q) => ({
        emit: (build) => {
          try {
            Queue.offerUnsafe(q, build());
          } catch {
            console.warn("linkshu inspector emission failed");
          }
        },
        events: Stream.fromQueue(q),
      }),
    ),
  );
  static readonly disabled: Layer.Layer<Inspector> = Layer.succeed(
    Inspector,
    noopInspector,
  );
  static readonly orNoop: Effect.Effect<InspectorService> = Effect.map(
    Effect.serviceOption(Inspector),
    Option.getOrElse(() => noopInspector),
  );
}

export const FiatRates = S.Struct({
  brlPerBtc: PosNum,
  chfPerBtc: PosNum,
  czkPerBtc: PosNum,
  eurPerBtc: PosNum,
  fetchedAtMs: PosNum,
  usdPerBtc: PosNum,
});
export type FiatRates = typeof FiatRates.Type;
export const FIAT_RATES_CACHE_STORAGE_KEY = "linky.fiat_rates.v1";
export const FIAT_RATES_TTL_MS = 10 * 60 * 1000;
const decRates = S.decodeUnknownOption(S.fromJsonString(FiatRates));
export const decodeFiatRates = (raw: string | null): FiatRates | null =>
  Option.getOrNull(decRates(raw));
export const isFiatRatesStale = (rates: FiatRates | null): boolean =>
  !rates || Date.now() - rates.fetchedAtMs >= FIAT_RATES_TTL_MS;
const decYadio = S.decodeUnknownOption(
  S.Struct({
    BTC: S.Struct({
      BRL: PosNum,
      CHF: PosNum,
      CZK: PosNum,
      EUR: PosNum,
      USD: PosNum,
    }),
  }),
);
export const fetchFiatRates = async (
  signal: AbortSignal,
): Promise<FiatRates | null> => {
  const res = await fetch("https://api.yadio.io/exrates/BTC", {
    headers: { Accept: "application/json" },
    signal,
  });
  const p = res.ok ? decYadio(await res.json()) : Option.none();
  if (p._tag === "None") return null;
  const { BRL, CHF, CZK, EUR, USD } = p.value.BTC;
  return {
    brlPerBtc: BRL,
    chfPerBtc: CHF,
    czkPerBtc: CZK,
    eurPerBtc: EUR,
    usdPerBtc: USD,
    fetchedAtMs: Date.now(),
  };
};
