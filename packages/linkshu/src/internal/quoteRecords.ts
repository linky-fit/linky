import { Effect, Option, Schema, Semaphore } from "effect";
import type {
  MintUrl,
  OperationId,
  QuoteId,
  UnixSeconds,
} from "../domain/primitives";
import type { InspectorService } from "../inspector/Inspector";
import type { KeyValueStoreService } from "../ports/KeyValueStore";
import { NewOperation } from "../ports/OperationStore";
import type {
  OperationKind,
  OperationPatch,
  OperationStatus,
  OperationStoreService,
  StoredOperation,
} from "../ports/OperationStore";
import { readStoredInteger } from "./counters";
import { insertOperation, patchOperation } from "./operations";

/**
 * Durable bookkeeping for a quote a flow must be able to finish after a
 * crash: a typed view over the `pending` operations of one kind. The flows
 * own what a record holds; this module owns how records map onto stored
 * operations, how long one may wait for the mint before it is retired, and
 * how records written by the pre-inventory releases into the key-value
 * store are carried over.
 */

/** What every durable quote record carries; flows add their own fields. */
export interface QuoteRecord {
  readonly id: OperationId;
  readonly mint: MintUrl;
  readonly quoteId: QuoteId;
  readonly createdAt: UnixSeconds;
  /** Mint-stated quote expiry; null when the mint sets none. */
  readonly expiresAt: UnixSeconds | null;
  /** First deterministic output slot of the latest attempt; null before one. */
  readonly counter: number | null;
}

export interface QuoteRecordCodec<R extends QuoteRecord> {
  readonly kind: OperationKind;
  readonly toOperation: (draft: Omit<R, "id">) => NewOperation;
  readonly fromOperation: (operation: StoredOperation) => R | null;
  /** Records the previous storage model kept in the key-value store. */
  readonly legacy: {
    readonly prefix: string;
    readonly decode: (raw: string) => Omit<R, "id"> | null;
  };
}

/** A record as the stores hold it now, other devices' synced writes included. */
export interface LatestRecord<R extends QuoteRecord> {
  readonly record: R;
  /** Some device stored the quote's proofs. */
  readonly done: boolean;
  /** The slot this device itself reserved and has not settled. */
  readonly ownSlot: number | null;
}

export interface QuoteRecordStore<R extends QuoteRecord> {
  readonly kind: OperationKind;
  readonly create: (draft: Omit<R, "id">) => Effect.Effect<R>;
  readonly latest: (record: R) => Effect.Effect<LatestRecord<R>>;
  /**
   * Re-points the record at the slot the latest attempt reserved, and keeps
   * the slot on this device, where no other device's attempt replaces it.
   * Writes nothing once the record is `done`.
   */
  readonly withCounter: (record: R, counter: number) => Effect.Effect<R>;
  /** A final outcome; the record leaves `readAll`. Never rewrites a `done` one. */
  readonly settle: (
    record: R,
    status: OperationStatus,
    details?: Pick<OperationPatch, "error" | "feePaid">,
  ) => Effect.Effect<void>;
  readonly read: (mint: MintUrl, quoteId: QuoteId) => Effect.Effect<R | null>;
  /** The quote's record whatever its status, both from one read of the store. */
  readonly find: (
    mint: MintUrl,
    quoteId: QuoteId,
  ) => Effect.Effect<{
    readonly record: R;
    readonly status: OperationStatus;
  } | null>;
  /** Whether a legacy key-value record for the quote awaits carry-over; writes nothing. */
  readonly hasLegacy: (
    mint: MintUrl,
    quoteId: QuoteId,
  ) => Effect.Effect<boolean>;
  /** Forgets this device's slot once another device settled the record. */
  readonly dropOwnSlot: (record: R) => Effect.Effect<void>;
  /**
   * Every open record, after carrying over legacy key-value records: the
   * pending ones, and those another device closed while this device's own
   * attempt is unsettled, as only its slot may lead to the proofs.
   */
  readonly readAll: Effect.Effect<ReadonlyArray<R>>;
  /** The mint-stated expiry, else `createdAt` plus the store's ttl. */
  readonly deadlineOf: (record: R) => number;
}

export interface QuoteRecordContext {
  readonly kv: KeyValueStoreService;
  readonly operationStore: OperationStoreService;
  readonly inspector: InspectorService;
}

export const quoteRecordStore = <R extends QuoteRecord>(
  ctx: QuoteRecordContext,
  codec: QuoteRecordCodec<R>,
  ttlSeconds: number,
): QuoteRecordStore<R> => {
  const ownSlotPrefix = `linkshu.quoteSlot.${codec.kind}.`;
  const ownSlotKey = (record: Pick<R, "id">) => ownSlotPrefix + record.id;

  const readOpen = Effect.gen(function* () {
    const ownSlotKeys = new Set(yield* ctx.kv.listKeys(ownSlotPrefix));
    return (yield* ctx.operationStore.loadAll).flatMap((operation) => {
      if (operation.kind !== codec.kind) return [];
      const record = codec.fromOperation(operation);
      return record !== null &&
        (operation.status === "pending" || ownSlotKeys.has(ownSlotKey(record)))
        ? [record]
        : [];
    });
  });

  const latest = (record: R): Effect.Effect<LatestRecord<R>> =>
    Effect.gen(function* () {
      const ownSlot = yield* readStoredInteger(ctx.kv, ownSlotKey(record), 0);
      const operation = (yield* ctx.operationStore.loadAll).find(
        ({ id }) => id === record.id,
      );
      return {
        record: (operation && codec.fromOperation(operation)) ?? record,
        done: operation?.status === "done",
        ownSlot: ownSlot === 0 ? null : ownSlot,
      };
    });

  const dropOwnSlot = (record: R) => ctx.kv.remove(ownSlotKey(record));

  const operationOf = (record: R) => ({
    id: record.id,
    kind: codec.kind,
    status: "pending" as const,
  });

  const create = (draft: Omit<R, "id">): Effect.Effect<R> =>
    Effect.flatMap(
      insertOperation(ctx, codec.toOperation(draft), `${codec.kind}-record`),
      (stored) => {
        const record = codec.fromOperation(stored);
        return record === null
          ? Effect.die(new Error(`stored ${codec.kind} record does not decode`))
          : Effect.succeed(record);
      },
    );

  const hasOperation = (draft: Omit<R, "id">) =>
    Effect.map(ctx.operationStore.loadAll, (operations) =>
      operations.some(
        (operation) =>
          operation.kind === codec.kind &&
          operation.mint === draft.mint &&
          operation.quoteId === draft.quoteId,
      ),
    );

  // One carry-over at a time, so none inserts after another's record settled.
  const carryOverLock = Semaphore.makeUnsafe(1);

  /**
   * Legacy key-value records become operations once, then their keys go. An
   * operation already stored for the quote wins, since inserting over it
   * would replace it.
   */
  const carryOverLegacy: Effect.Effect<void> = carryOverLock.withPermit(
    Effect.gen(function* () {
      const keys = yield* ctx.kv.listKeys(codec.legacy.prefix);
      for (const key of keys) {
        const raw = yield* ctx.kv.get(key);
        const draft = raw === null ? null : codec.legacy.decode(raw);
        if (draft !== null && !(yield* hasOperation(draft)))
          yield* create(draft);
        yield* ctx.kv.remove(key);
      }
    }),
  );

  return {
    kind: codec.kind,
    create,
    latest,
    dropOwnSlot,
    withCounter: (record, counter) =>
      Effect.gen(function* () {
        if (!(yield* latest(record)).done) {
          yield* ctx.kv.set(ownSlotKey(record), String(counter));
          yield* patchOperation(
            ctx,
            operationOf(record),
            { counter },
            "attempt",
          );
        }
        return { ...record, counter };
      }),
    settle: (record, status, details) =>
      Effect.gen(function* () {
        if ((yield* latest(record)).done) {
          if (status === "done") yield* dropOwnSlot(record);
          return;
        }
        yield* patchOperation(
          ctx,
          operationOf(record),
          {
            status,
            error: null,
            // Another device's attempt may have moved it meanwhile.
            ...(status === "done" && record.counter !== null
              ? { counter: record.counter }
              : {}),
            ...details,
          },
          `${codec.kind}-${status}`,
        );
        yield* dropOwnSlot(record);
      }),
    read: (mint, quoteId) =>
      Effect.map(
        readOpen,
        (records) =>
          records.find(
            (record) => record.mint === mint && record.quoteId === quoteId,
          ) ?? null,
      ),
    find: (mint, quoteId) =>
      Effect.map(ctx.operationStore.loadAll, (operations) => {
        for (const operation of operations) {
          if (operation.kind !== codec.kind) continue;
          const record = codec.fromOperation(operation);
          if (record?.mint === mint && record.quoteId === quoteId)
            return { record, status: operation.status };
        }
        return null;
      }),
    hasLegacy: (mint, quoteId) =>
      Effect.map(
        ctx.kv.get(
          codec.legacy.prefix +
            [mint, quoteId].map(encodeURIComponent).join("."),
        ),
        (raw) => raw !== null && codec.legacy.decode(raw) !== null,
      ),
    readAll: Effect.andThen(carryOverLegacy, readOpen),
    deadlineOf: (record) => record.expiresAt ?? record.createdAt + ttlSeconds,
  };
};

/** Decodes a legacy key-value record; anything that does not parse is dropped. */
export const legacyDecoder =
  <A, I>(schema: Schema.Codec<A, I>) =>
  (raw: string): A | null =>
    Option.getOrNull(
      Schema.decodeUnknownOption(Schema.fromJsonString(schema))(raw),
    );
