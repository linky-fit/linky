import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { Clock, Context, Effect, Layer, Schema as S } from "effect";
import * as D from "../domain";

/** Deterministic store id hash; never exposes raw secrets or token text. */
export const deriveStoreId = (key: string) =>
  bytesToHex(sha256(new TextEncoder().encode(key))).slice(0, 32);
export interface CashuSeedService {
  readonly bip39Seed: D.Bip39Seed;
}
/** Raw 64-byte BIP-39 seed; linkshu is the trust boundary for deterministic derivations. */
export class CashuSeed extends Context.Service<CashuSeed, CashuSeedService>()(
  "linkshu/CashuSeed",
) {
  static fromBytes(bip39Seed: D.Bip39Seed): Layer.Layer<CashuSeed> {
    return Layer.succeed(CashuSeed, { bip39Seed });
  }
}
/** Opaque proof of lease ownership; only its issuer can renew or release it. */
export const LeaseId = S.Trimmed.pipe(
  S.check(S.isNonEmpty()),
  S.brand("LeaseId"),
);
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
        const cur = leases.get(k);
        if (cur && cur.expiresAt > now) return null;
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
  mint: D.MintUrl,
  unit: D.CurrencyUnit,
  keysetId: S.NullOr(D.KeysetId),
  amount: D.Amount,
  feeReserve: S.NullOr(D.NonNegativeAmount),
  inputsTotal: S.NullOr(D.Amount),
  quoteId: S.NullOr(D.QuoteId),
  invoice: S.NullOr(D.Bolt11Invoice),
  sourceMint: S.NullOr(D.MintUrl),
  counter: S.NullOr(S.Natural),
  locked: S.NullOr(S.Boolean),
  expiresAt: S.NullOr(D.UnixSeconds),
  createdAt: D.UnixSeconds,
  tokenText: S.NullOr(D.TokenText),
  error: S.NullOr(S.String),
};
export class StoredOperation extends S.Class<StoredOperation>(
  "StoredOperation",
)({ id: D.OperationId, ...opFields }) {}
export class NewOperation extends S.Class<NewOperation>("NewOperation")(
  opFields,
) {}
export interface OperationPatch {
  readonly status?: OperationStatus;
  readonly keysetId?: D.KeysetId;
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
    id: D.OperationId,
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
    ...(p.status !== undefined ? { status: p.status } : {}),
    ...(p.keysetId !== undefined ? { keysetId: p.keysetId } : {}),
    ...(p.counter !== undefined ? { counter: p.counter } : {}),
    ...(p.error !== undefined ? { error: p.error } : {}),
  });
export const makeInMemoryOperationStore = (): OperationStoreService => {
  const ops = new Map<D.OperationId, StoredOperation>();
  return {
    insert: (op) =>
      Effect.sync(() => {
        const id = D.OperationId.make(deriveStoreId(operationKeyOf(op)));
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
  mint: D.MintUrl,
  unit: D.CurrencyUnit,
  keysetId: D.KeysetId,
  amount: D.Amount,
  secret: S.NonEmptyString,
  C: S.String.check(S.isPattern(/^(?:[0-9a-f]{2})+$/i)),
  dleq: S.NullOr(S.String),
  state: ProofState,
  operationId: S.NullOr(D.OperationId),
};
export class StoredProof extends S.Class<StoredProof>("StoredProof")({
  id: D.ProofId,
  ...proofFields,
  createdAt: D.UnixSeconds,
}) {}
export class NewProof extends S.Class<NewProof>("NewProof")(proofFields) {}
export interface ProofPatch {
  readonly state?: ProofState;
  readonly operationId?: D.OperationId | null;
}
export interface ProofUpdate {
  readonly id: D.ProofId;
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
    operationId: D.OperationId,
  ) => Effect.Effect<ReadonlyArray<StoredProof>>;
  readonly findOldestByKeysets: (
    keysetIds: ReadonlyArray<D.KeysetId>,
  ) => Effect.Effect<ReadonlyArray<StoredProof>>;
}
export class ProofStore extends Context.Service<
  ProofStore,
  ProofStoreService
>()("linkshu/ProofStore") {}
export const applyProofWrite = (
  rows: Map<D.ProofId, StoredProof>,
  batch: ProofWrite,
  now: D.UnixSeconds,
): ReadonlyArray<StoredProof> => {
  const stored = (batch.insert ?? []).map((p) => {
    const id = D.ProofId.make(deriveStoreId(p.secret));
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
          ...(patch.state !== undefined ? { state: patch.state } : {}),
          ...(patch.operationId !== undefined
            ? { operationId: patch.operationId }
            : {}),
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
  const proofs = new Map<D.ProofId, StoredProof>();
  const all = Effect.sync(() => [...proofs.values()]);
  return {
    write: (b) =>
      Effect.map(Clock.currentTimeMillis, (ms) =>
        applyProofWrite(proofs, b, D.UnixSeconds.make(Math.floor(ms / 1000))),
      ),
    ...proofReadsOf(all),
    all,
  };
};
export const inMemoryProofStore: Layer.Layer<ProofStore> = Layer.sync(
  ProofStore,
  makeInMemoryProofStore,
);
