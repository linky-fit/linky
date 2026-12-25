import {
  NonNegativeInt,
  PositiveInt,
  sqliteFalse,
  sqliteTrue,
} from "@evolu/common";
import {
  OperationId,
  operationKeyOf,
  OperationStore,
  ProofId,
  ProofState,
  ProofStore,
  StoredOperation,
  StoredProof,
  UnixSeconds,
} from "@linky-fit/linkshu";
import type { TokenText } from "@linky-fit/linkshu";
import type {
  NewOperation,
  NewProof,
  OperationPatch,
  OperationStoreService,
  ProofPatch,
  ProofStoreService,
} from "@linky-fit/linkshu";
import { Clock, Duration, Effect, Layer, Option, Schema } from "effect";
import type {
  Patch,
  RowNotFound,
  RowWrite,
  ShardDbError,
  WriteRow,
} from "../core";
import { oldestPerValue } from "../core/ShardDb";
import {
  CashuOperationId,
  cashuOperationIdFor,
  CashuProofId,
  cashuProofIdFor,
  NonEmptyString,
  NonEmptyString100,
  NonEmptyString1000,
} from "@linky-fit/domain";
import type {
  CashuOperationRow,
  CashuProofRow,
  LinkyDbSchema,
} from "../model/schema";
import type { LinkyStore } from "../model/store";
import { tableRepository } from "./tableRepository";

/**
 * Linkshu's `ProofStore` and `OperationStore` ports over the cashu scope.
 * Ids derive from the proof secret and the operation key, so every device
 * converges on one row; the shard store keeps updates on the active shard
 * (copy-on-write), which is what makes an update of a proof born in an old
 * shard land where it belongs instead of creating a phantom row.
 *
 * Two devices can still leave two copies of one proof in different shards
 * (both wrote it while one of them had not yet seen a rotation), and a
 * copy-forward can tombstone a copy another device marks spent afterwards.
 * `spent` is terminal, so a proof reads as spent when any copy in any
 * visible shard says so, tombstoned or not; the next update patches the
 * copy that wins the ordinary merge and the copies agree again.
 */

const decodeStoredProof = Schema.decodeUnknownOption(StoredProof);
const decodeStoredOperation = Schema.decodeUnknownOption(StoredOperation);
// Evolu keeps unchanged row objects across query reads, so decoding once per row object avoids re-validating every proof/operation on each wallet update.
const storedProofCache = new WeakMap<CashuProofRow, StoredProof | null>();
const storedOperationCache = new WeakMap<
  CashuOperationRow,
  StoredOperation | null
>();

const isoToUnixSeconds = (iso: string): number =>
  Math.max(1, Math.floor(Date.parse(iso) / 1000));

/** A stored row in the port's shape; `null` for a row that does not validate. */
export const toStoredProof = (row: CashuProofRow): StoredProof | null => {
  const cached = storedProofCache.get(row);
  if (cached !== undefined) return cached;
  const decoded = decodeStoredProof({
    id: row.id,
    mint: row.mint,
    unit: row.unit,
    keysetId: row.keysetId,
    amount: row.amount,
    secret: row.secret,
    C: row.c,
    dleq: row.dleq,
    state: row.state,
    operationId: row.operationId,
    reviewSwapFailed: row.reviewSwapFailed === sqliteTrue,
    reviewDismissed: row.reviewDismissed === sqliteTrue,
    sourceOperationId: row.sourceOperationId ?? undefined,
    createdAt: isoToUnixSeconds(row.createdAt),
  });
  const value = decoded._tag === "Some" ? decoded.value : null;
  storedProofCache.set(row, value);
  return value;
};

export const received = (row: CashuOperationRow): boolean =>
  row.kind === "receive" && (row.receivedAtSec ?? 0) > 0;

export const toStoredOperation = (
  row: CashuOperationRow,
): StoredOperation | null => {
  const cached = storedOperationCache.get(row);
  if (cached !== undefined) return cached;
  const done = received(row);
  const decoded = decodeStoredOperation({
    id: row.id,
    kind: row.kind,
    status: done ? "done" : row.status,
    mint: row.mint,
    unit: row.unit,
    keysetId: row.keysetId,
    amount: row.amount,
    feeReserve: row.feeReserve,
    swapFee: row.swapFee ?? undefined,
    feePaid: row.feePaid ?? undefined,
    inputsTotal: row.inputsTotal,
    quoteId: row.quoteId,
    invoice: row.invoice,
    note: row.note ?? undefined,
    label: row.label ?? undefined,
    sourceMint: row.sourceMint,
    sourceOperationId: row.sourceOperationId ?? undefined,
    counter: row.counter,
    ...(row.counterAfterSwap != null
      ? { counterAfterSwap: row.counterAfterSwap }
      : {}),
    locked: row.locked === null ? null : row.locked === sqliteTrue,
    expiresAt: row.expiresAtSec,
    createdAt: row.createdAtSec,
    tokenText: row.tokenText,
    error: done ? null : row.error,
    ...(done ? { receivedAt: row.receivedAtSec } : {}),
  });
  const value = decoded._tag === "Some" ? decoded.value : null;
  storedOperationCache.set(row, value);
  return value;
};

const toOperationIdColumn = (
  operationId: string | null,
): CashuOperationId | null => {
  if (operationId === null) return null;
  const decoded = CashuOperationId.fromUnknown(operationId);
  if (!decoded.ok) throw new Error("cashuProof operationId is not an Evolu id");
  return decoded.value;
};

const toOperationIdOrThrow = (id: string): CashuOperationId => {
  const decoded = CashuOperationId.fromUnknown(id);
  if (!decoded.ok) throw new Error("cashuOperation id is not an Evolu id");
  return decoded.value;
};

type ProofColumns = WriteRow<LinkyDbSchema["cashuProof"]>;
type OperationColumns = WriteRow<LinkyDbSchema["cashuOperation"]>;

const toProofColumns = (proof: NewProof, id: CashuProofId): ProofColumns => ({
  id,
  mint: NonEmptyString1000.orThrow(proof.mint),
  unit: NonEmptyString100.orThrow(proof.unit),
  keysetId: NonEmptyString100.orThrow(proof.keysetId),
  amount: PositiveInt.orThrow(proof.amount),
  secret: NonEmptyString1000.orThrow(proof.secret),
  c: NonEmptyString1000.orThrow(proof.C),
  ...(proof.dleq !== null
    ? { dleq: NonEmptyString1000.orThrow(proof.dleq) }
    : {}),
  state: NonEmptyString100.orThrow(proof.state),
  ...(proof.sourceOperationId !== undefined
    ? { sourceOperationId: toOperationIdOrThrow(proof.sourceOperationId) }
    : {}),
  ...(proof.operationId !== null
    ? { operationId: toOperationIdOrThrow(proof.operationId) }
    : {}),
});

/** Newest shard first, unless any copy (even a tombstone) records a terminal outcome. */
export const mergeCopies = <R extends CashuProofRow | CashuOperationRow>(
  copies: ReadonlyArray<R>,
  terminal: (row: R) => boolean,
): ReadonlyArray<R> => {
  const byId = new Map<string, R>();
  for (const copy of copies) {
    const current = byId.get(copy.id);
    if (current === undefined || (terminal(copy) && !terminal(current)))
      byId.set(copy.id, copy);
  }
  return [...byId.values()].filter(
    (row) => row.isDeleted !== 1 || terminal(row),
  );
};

export const mergeProofCopies = (copies: ReadonlyArray<CashuProofRow>) =>
  mergeCopies(copies, (row) => row.state === "spent");

const toProofPatch = (
  patch: ProofPatch,
): Patch<LinkyDbSchema["cashuProof"]> => ({
  ...(patch.sourceOperationId !== undefined
    ? { sourceOperationId: toOperationIdOrThrow(patch.sourceOperationId) }
    : {}),
  ...(patch.reviewSwapFailed !== undefined
    ? { reviewSwapFailed: patch.reviewSwapFailed ? sqliteTrue : sqliteFalse }
    : {}),
  ...(patch.reviewDismissed !== undefined
    ? { reviewDismissed: patch.reviewDismissed ? sqliteTrue : sqliteFalse }
    : {}),
  ...(patch.state !== undefined
    ? { state: NonEmptyString100.orThrow(patch.state) }
    : {}),
  ...(patch.operationId !== undefined
    ? { operationId: toOperationIdColumn(patch.operationId) }
    : {}),
});

/** The text columns cap at 1000 chars; a longer error or note is cut. */
const toTextColumn = (value: string | null | undefined) => {
  const text = (value ?? "").trim().slice(0, 1000);
  return text ? NonEmptyString1000.orThrow(text) : null;
};

const withError = (error: ReturnType<typeof toTextColumn>) =>
  error === null ? {} : { error };

const withNote = (note: ReturnType<typeof toTextColumn>) =>
  note === null ? {} : { note };

const toOperationColumns = (
  operation: NewOperation,
  id: CashuOperationId,
): OperationColumns => ({
  id,
  ...withError(toTextColumn(operation.error)),
  ...withNote(toTextColumn(operation.note)),
  kind: NonEmptyString100.orThrow(operation.kind),
  status: NonEmptyString100.orThrow(operation.status),
  mint: NonEmptyString1000.orThrow(operation.mint),
  unit: NonEmptyString100.orThrow(operation.unit),
  ...(operation.keysetId !== null
    ? { keysetId: NonEmptyString100.orThrow(operation.keysetId) }
    : {}),
  amount: PositiveInt.orThrow(operation.amount),
  ...(operation.feeReserve !== null
    ? { feeReserve: NonNegativeInt.orThrow(operation.feeReserve) }
    : {}),
  ...(operation.swapFee !== undefined
    ? { swapFee: NonNegativeInt.orThrow(operation.swapFee) }
    : {}),
  ...(operation.feePaid !== undefined
    ? { feePaid: NonNegativeInt.orThrow(operation.feePaid) }
    : {}),
  ...(operation.inputsTotal !== null
    ? { inputsTotal: PositiveInt.orThrow(operation.inputsTotal) }
    : {}),
  ...(operation.quoteId !== null
    ? { quoteId: NonEmptyString1000.orThrow(operation.quoteId) }
    : {}),
  ...(operation.invoice !== null
    ? { invoice: NonEmptyString.orThrow(operation.invoice) }
    : {}),
  ...(operation.sourceMint !== null
    ? { sourceMint: NonEmptyString1000.orThrow(operation.sourceMint) }
    : {}),
  ...(operation.sourceOperationId !== undefined
    ? { sourceOperationId: toOperationIdOrThrow(operation.sourceOperationId) }
    : {}),
  ...(operation.counter !== null
    ? { counter: NonNegativeInt.orThrow(operation.counter) }
    : {}),
  ...(operation.counterAfterSwap !== undefined
    ? { counterAfterSwap: NonNegativeInt.orThrow(operation.counterAfterSwap) }
    : {}),
  ...(operation.locked !== null
    ? { locked: operation.locked ? sqliteTrue : sqliteFalse }
    : {}),
  ...(operation.expiresAt !== null
    ? { expiresAtSec: PositiveInt.orThrow(operation.expiresAt) }
    : {}),
  createdAtSec: PositiveInt.orThrow(operation.createdAt),
  ...(operation.tokenText !== null
    ? { tokenText: NonEmptyString.orThrow(operation.tokenText) }
    : {}),
});

const toOperationPatch = (
  patch: OperationPatch,
): Patch<LinkyDbSchema["cashuOperation"]> => ({
  ...(patch.feePaid !== undefined
    ? { feePaid: NonNegativeInt.orThrow(patch.feePaid) }
    : {}),
  ...(patch.receivedAt !== undefined
    ? { receivedAtSec: PositiveInt.orThrow(patch.receivedAt) }
    : {}),
  ...(patch.status !== undefined
    ? { status: NonEmptyString100.orThrow(patch.status) }
    : {}),
  ...(patch.keysetId !== undefined
    ? { keysetId: NonEmptyString100.orThrow(patch.keysetId) }
    : {}),
  ...(patch.counter !== undefined
    ? { counter: NonNegativeInt.orThrow(patch.counter) }
    : {}),
  ...(patch.error !== undefined ? { error: toTextColumn(patch.error) } : {}),
});

/** The ports say "unknown id: no-op"; an id that is not even an Evolu id cannot be stored, so it is unknown too. */
const patchKnownRow = <Id, E extends { readonly _tag: string }>(
  decoded: { readonly ok: true; readonly value: Id } | { readonly ok: false },
  apply: (id: Id) => Effect.Effect<void, E>,
): Effect.Effect<void> =>
  !decoded.ok
    ? Effect.void
    : apply(decoded.value).pipe(
        Effect.catchIf(
          (error) => error._tag === "RowNotFound",
          () => Effect.void,
        ),
        Effect.orDie,
      );

/**
 * On a device restoring the account every read but `arrivedProofs` waits until
 * the whole account arrived: spent marks and counters may still be missing.
 */
export interface WalletRepository {
  readonly proofs: ProofStoreService;
  readonly operations: OperationStoreService;
  /** Sets the user's label on an operation, or removes it with null. */
  readonly labelOperation: (
    id: OperationId,
    label: string | null,
  ) => Effect.Effect<void, ShardDbError | RowNotFound>;
  readonly proofStore: Layer.Layer<ProofStore>;
  readonly operationStore: Layer.Layer<OperationStore>;
  /** Every proof in any state, spent included: a full read for backups, never for wallet decisions. */
  readonly allProofs: Effect.Effect<ReadonlyArray<StoredProof>>;
  /** The unspent proofs a restore brought so far: to show, never to spend or decide on. */
  readonly arrivedProofs: Effect.Effect<ReadonlyArray<StoredProof>>;
  readonly subscribe: (listener: () => void) => () => void;
  /** Fires on changes to the proofs of these operations, spent ones included. */
  readonly subscribeOperations: (
    operationIds: ReadonlyArray<OperationId>,
    listener: () => void,
  ) => () => void;
  /**
   * Waits up to `timeout` for a receive of exactly this token text to record
   * its success in this wallet, on this device or synced from another. A
   * receive that failed, was dismissed or is still pending never counts.
   */
  readonly awaitReceived: (
    tokenText: TokenText,
    timeout: Duration.Input,
  ) => Effect.Effect<boolean>;
}

/** A proof whose merged state is not spent has a live copy in one of these states. */
const unspentFilter = {
  table: "cashuProof",
  column: "state",
  values: ProofState.literals.filter((state) => state !== "spent"),
} as const;

/**
 * The proofs any copy names an operation on: a spent mark may sit in a
 * tombstoned copy, so tombstones count, and the merge keeps the true owners.
 */
const operationFilter = (operationIds: ReadonlyArray<CashuOperationId>) =>
  ({
    table: "cashuProof",
    column: "operationId",
    values: operationIds,
    matchTombstones: true,
  }) as const;

const toCashuOperationIds = (
  operationIds: ReadonlyArray<string>,
): ReadonlyArray<CashuOperationId> =>
  operationIds.flatMap((id) => {
    const decoded = CashuOperationId.fromUnknown(id);
    return decoded.ok ? [decoded.value] : [];
  });

const toStoredProofs = (
  rows: ReadonlyArray<CashuProofRow>,
): ReadonlyArray<StoredProof> =>
  rows.flatMap((row) => {
    const stored = toStoredProof(row);
    return stored === null ? [] : [stored];
  });

export const makeWalletRepository = (store: LinkyStore): WalletRepository => {
  const proofTable = tableRepository(store, "cashu", "cashuProof");
  const operationTable = tableRepository(store, "cashu", "cashuOperation");
  const onceRestored = <A>(read: Effect.Effect<A>): Effect.Effect<A> =>
    Effect.andThen(store.restored, read);

  const arrivedProofs = Effect.map(
    store.copiesWhere(
      "cashu",
      "cashuProof",
      unspentFilter.column,
      unspentFilter.values,
    ),
    (copies) =>
      toStoredProofs(
        mergeProofCopies(copies).filter((row) => row.state !== "spent"),
      ),
  );

  const proofs: ProofStoreService = {
    // One mutate and one rotation check for the whole batch.
    write: ({ insert = [], update = [] }) =>
      Effect.gen(function* () {
        const inserted = insert.map((proof) => ({
          proof,
          id: cashuProofIdFor(proof.secret),
        }));
        const newest = new Map<string, CashuProofRow>();
        if (inserted.length > 0)
          for (const copy of yield* store.copiesOfIds(
            "cashu",
            "cashuProof",
            inserted.map(({ id }) => id),
          ))
            if (!newest.has(copy.id)) newest.set(copy.id, copy);
        const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
        const writes: Array<RowWrite<LinkyDbSchema["cashuProof"]>> = [];
        const stored = inserted.map(({ proof, id }) => {
          const copy = newest.get(id);
          const previous = copy?.isDeleted === 1 ? undefined : copy;
          const columns = toProofColumns(proof, id);
          writes.push(
            previous === undefined
              ? { kind: "insert", row: columns }
              : { kind: "update", id, patch: columns },
          );
          return new StoredProof({
            ...proof,
            id: ProofId.make(id),
            reviewSwapFailed: previous?.reviewSwapFailed === sqliteTrue,
            reviewDismissed: previous?.reviewDismissed === sqliteTrue,
            sourceOperationId:
              proof.sourceOperationId ??
              (previous?.sourceOperationId
                ? OperationId.make(previous.sourceOperationId)
                : undefined),
            createdAt: UnixSeconds.make(
              previous === undefined
                ? now
                : isoToUnixSeconds(previous.createdAt),
            ),
          });
        });
        for (const { id, patch } of update) {
          // An id that is not even an Evolu id cannot be stored, so it is unknown.
          const decoded = CashuProofId.fromUnknown(id);
          if (decoded.ok)
            writes.push({
              kind: "update",
              id: decoded.value,
              patch: toProofPatch(patch),
            });
        }
        yield* store.write("cashu", "cashuProof", writes);
        yield* proofTable.maybeRotate;
        return stored;
      }).pipe(Effect.orDie),
    loadUnspent: onceRestored(arrivedProofs),
    findBySecrets: (secrets) =>
      onceRestored(
        Effect.map(
          store.copiesOfIds(
            "cashu",
            "cashuProof",
            secrets.map(cashuProofIdFor),
          ),
          (copies) => toStoredProofs(mergeProofCopies(copies)),
        ),
      ),
    findByOperation: (operationId) => {
      const decoded = CashuOperationId.fromUnknown(operationId);
      if (!decoded.ok) return Effect.succeed([]);
      const { table, column, values, matchTombstones } = operationFilter([
        decoded.value,
      ]);
      return onceRestored(
        Effect.map(
          store.copiesWhere("cashu", table, column, values, {
            matchTombstones,
          }),
          (copies) =>
            toStoredProofs(
              mergeProofCopies(copies).filter(
                (row) => row.operationId === decoded.value,
              ),
            ),
        ),
      );
    },
    // Ties on `createdAt` go to the lowest mint, as linkshu binds keysets.
    findOldestByKeysets: (keysetIds) =>
      Effect.gen(function* () {
        yield* store.restored;
        const oldest = yield* store.oldestWhere(
          "cashu",
          "cashuProof",
          "keysetId",
          keysetIds,
          "mint",
        );
        const undecodable = oldest.flatMap((row) =>
          toStoredProof(row) === null && row.keysetId !== null
            ? [row.keysetId]
            : [],
        );
        if (undecodable.length === 0) return toStoredProofs(oldest);
        const copies = yield* store.copiesWhere(
          "cashu",
          "cashuProof",
          "keysetId",
          undecodable,
          { matchTombstones: true },
        );
        return toStoredProofs([
          ...oldest,
          ...oldestPerValue(
            copies.filter((row) => toStoredProof(row) !== null),
            "keysetId",
            undecodable,
            "mint",
          ),
        ]);
      }),
  };

  const operations: OperationStoreService = {
    insert: (operation) =>
      Effect.gen(function* () {
        const id = cashuOperationIdFor(operationKeyOf(operation));
        const previous = yield* operationTable.byId(id);
        const columns = toOperationColumns(operation, id);
        yield* previous === null
          ? operationTable.insert(columns)
          : operationTable.update(id, columns);
        return new StoredOperation({ ...operation, id: OperationId.make(id) });
      }).pipe(Effect.orDie),
    update: (id, patch) =>
      patchKnownRow(CashuOperationId.fromUnknown(id), (operationId) =>
        operationTable.update(operationId, toOperationPatch(patch)),
      ),
    loadAll: onceRestored(
      Effect.map(store.copies("cashu", "cashuOperation"), (copies) =>
        mergeCopies(copies, received).flatMap((row) => {
          const stored = toStoredOperation(row);
          return stored === null ? [] : [stored];
        }),
      ),
    ),
  };

  const awaitReceived: WalletRepository["awaitReceived"] = (
    tokenText,
    timeout,
  ) => {
    // The marker may sit in a tombstoned copy, as in `loadAll`.
    const filter = {
      table: "cashuOperation",
      column: "tokenText",
      values: [tokenText],
      matchTombstones: true,
    } as const;
    const isReceived = Effect.map(
      store.copiesWhere(
        "cashu",
        filter.table,
        filter.column,
        filter.values,
        filter,
      ),
      (copies) => copies.some(received),
    );
    return Effect.callback<true>((resume) => {
      const check = () =>
        Effect.runFork(
          Effect.map(isReceived, (done) => {
            if (done) resume(Effect.succeed(true));
          }),
        );
      const unsubscribe = store.subscribeWhere("cashu", filter, check);
      check();
      return Effect.sync(unsubscribe);
    }).pipe(Effect.timeoutOption(timeout), Effect.map(Option.isSome));
  };

  return {
    proofs,
    operations,
    labelOperation: (id, label) =>
      Effect.gen(function* () {
        const operationId = toOperationIdOrThrow(id);
        const copies = yield* store.copiesOfIds("cashu", "cashuOperation", [
          operationId,
        ]);
        // `loadAll` prefers a copy with the marker, so the labelled one takes over its outcome.
        const marked = copies.find(received);
        yield* operationTable.update(operationId, {
          label: toTextColumn(label),
          ...(marked
            ? { receivedAtSec: marked.receivedAtSec, feePaid: marked.feePaid }
            : {}),
        });
      }),
    awaitReceived,
    proofStore: Layer.succeed(ProofStore, proofs),
    operationStore: Layer.succeed(OperationStore, operations),
    allProofs: onceRestored(
      Effect.map(store.copies("cashu", "cashuProof"), (copies) =>
        toStoredProofs(mergeProofCopies(copies)),
      ),
    ),
    arrivedProofs,
    subscribe: (listener) =>
      store.subscribeWhere("cashu", unspentFilter, listener),
    subscribeOperations: (operationIds, listener) => {
      const filter = operationFilter(toCashuOperationIds(operationIds));
      return filter.values.length === 0
        ? () => {}
        : store.subscribeWhere("cashu", filter, listener);
    },
  };
};
