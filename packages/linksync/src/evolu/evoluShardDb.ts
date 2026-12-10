import type {
  AppOwnerEvolu,
  DeleteOwnerError,
  EvoluSchema,
  LoadQueryOptions,
  Owner,
  OwnerId,
  Query,
  QueryRows,
  ReadonlyStore,
  Result,
  Row as EvoluRow,
  ShardOwner,
  SyncState,
} from "@evolu/common";
import {
  createQueryBuilder,
  IdBytes,
  idBytesToId,
  kyselySql,
  maxMutationSize,
  OwnerId as OwnerIdType,
  ownerIdToOwnerIdBytes,
  sqliteFalse,
  sqliteTrue,
} from "@evolu/common";
import { Duration, Effect } from "effect";
import type {
  Columns,
  CopiesWhereOptions,
  Mutation,
  OwnerUsage,
  Row,
  ShardDb,
  SystemColumns,
} from "../core";
import { ShardDbError } from "../core";
import { oldestPerValue } from "../core/ShardDb";
import { LinkySchema, type LinkyDbSchema } from "../model/schema";
import { LinkyEvoluSchema } from "./linkyEvoluSchema";

/**
 * The `ShardDb` port over a live Evolu 8 instance: the one place the package
 * touches Evolu's runtime.
 *
 * The port is table-dynamic while Evolu's mutation types are per-table
 * generics, so mutations are called through untyped references and queries
 * compile with `kyselySql` over validated table and column names. Every column
 * value is checked against its Evolu type before queueing, which Evolu 8 leaves
 * to the app.
 *
 * A write resolves once Evolu reports it stored (`onSuccess`), when its
 * subscribed queries already reflect it, and fails with its whole batch: Evolu
 * stores the mutations queued in one microtask as one transaction.
 *
 * An owner counts as synced once a route of it finished a clean sync round in
 * Evolu's sync state (`completeAt !== null`) and, when the history changed
 * since the reads were loaded, every table read so far is loaded afresh after
 * that: sync state and query refreshes reach the page on separate channels, in
 * either order.
 */

export type LinkyEvolu = AppOwnerEvolu<typeof LinkyEvoluSchema>;

/**
 * What the adapter needs from the instance. The mutations are called
 * untyped, so any function stands in for them.
 */
export interface EvoluRuntime {
  readonly name: string;
  readonly loadQuery: (
    query: UntypedQuery,
    options?: LoadQueryOptions,
  ) => Promise<QueryRows<EvoluRow>>;
  readonly subscribeQuery: (
    query: UntypedQuery,
  ) => (listener: () => void) => () => void;
  readonly upsert: (...args: never[]) => unknown;
  readonly update: (...args: never[]) => unknown;
  readonly getMutationSize: (...args: never[]) => unknown;
  readonly useOwner: (owner: Owner) => () => void;
  readonly deleteOwner: (
    owner: ShardOwner,
  ) => Promise<Result<void, DeleteOwnerError>>;
}

type LinkyTable = keyof LinkyDbSchema & string;
type UntypedRow = Readonly<Record<string, unknown>>;
type UntypedQuery = Query<typeof LinkyEvoluSchema, EvoluRow>;

const isTable = (table: string): table is LinkyTable => table in LinkySchema;
const schema: EvoluSchema = LinkyEvoluSchema;

const isColumnOf = (table: LinkyTable, column: string): boolean =>
  column in LinkySchema[table];

const createQuery = createQueryBuilder(LinkyEvoluSchema);

const rawQuery = <R extends EvoluRow>(
  subquery: ReturnType<typeof kyselySql<R>>,
  alias: string,
  options?: { readonly prepare?: boolean },
) =>
  createQuery((db) => db.selectFrom(subquery.as(alias)).selectAll(), options);

type StoredRow = Columns &
  Omit<SystemColumns, "createdAt" | "updatedAt"> & {
    readonly createdAt: string | null;
    readonly updatedAt: string | null;
  };

const isStoredRow = (row: UntypedRow): row is StoredRow =>
  typeof row.id === "string" &&
  OwnerIdType.fromUnknown(row.ownerId).ok &&
  (row.createdAt === null || typeof row.createdAt === "string") &&
  (row.updatedAt === null || typeof row.updatedAt === "string");

// Evolu leaves `updatedAt` null until a change after the row's first one, and
// Evolu 7 left `createdAt` null on a row an update created; the port promises both times.
const withChangeTimes = (row: StoredRow): ReadonlyArray<Row<Columns>> => {
  const createdAt = row.createdAt ?? row.updatedAt;
  const updatedAt = row.updatedAt ?? row.createdAt;
  return createdAt === null || updatedAt === null
    ? []
    : [{ ...row, createdAt, updatedAt }];
};

// Keeps one `in` list's bound parameters far below SQLite's limit.
const ID_CHUNK = 500;

const chunked = <A>(items: ReadonlyArray<A>): ReadonlyArray<ReadonlyArray<A>> =>
  Array.from({ length: Math.ceil(items.length / ID_CHUNK) }, (_, index) =>
    items.slice(index * ID_CHUNK, (index + 1) * ID_CHUNK),
  );

/** A write Evolu could not store, with the rest of its batch. */
export interface FailedWrite {
  readonly tables: ReadonlyArray<string>;
  readonly ownerIds: ReadonlyArray<OwnerId>;
  readonly rows: number;
  readonly error: string;
}

/** A write Evolu stored, with how long it took from queueing to `onSuccess`. */
export interface AppliedWrite {
  readonly tables: ReadonlyArray<string>;
  readonly rows: number;
  readonly durationMs: number;
}

/** A read Evolu answered slowly, with time spent in SQLite and mapping rows. */
export interface SlowRead {
  readonly table: string;
  readonly rows: number;
  readonly queryMs: number;
  readonly mapMs: number;
  readonly durationMs: number;
}

const SLOW_READ_MS = 100;

/** What the adapter did and how long it took, for diagnostics; only an adapter created with `onTrace` builds these. */
export type EvoluDbTrace =
  | {
      readonly _tag: "Read";
      readonly table: string;
      readonly kind: "table" | "copies" | "copiesWhere" | "oldest";
      readonly rows: number;
      /** Round trip to SQLite, Evolu's cache included. */
      readonly queryMs: number;
      /** Turning Evolu's rows into the port's; 0 when the result was mapped before. */
      readonly mapMs: number;
      /** Loaded with `cache: false` because a finished sync round found new history since the query last loaded. */
      readonly uncached: boolean;
    }
  | {
      readonly _tag: "SyncGeneration";
      readonly generation: number;
      /** The owners whose finished sync round found new history and started this generation. */
      readonly owners: ReadonlyArray<OwnerId>;
      /** Uncached reloads the previous generation caused. */
      readonly uncachedReloads: number;
    };

export interface EvoluShardDbOptions {
  readonly syncState: ReadonlyStore<SyncState | null>;
  /** Without a relay `useOwner` subscribes nothing, because Evolu syncs nothing then. */
  readonly hasEvoluRelay: boolean;
  readonly onOwnerDeleted?: (
    listener: (ownerId: OwnerId) => void,
  ) => () => void;
  readonly onWriteFailed?: (write: FailedWrite) => void;
  readonly onWriteApplied?: (write: AppliedWrite) => void;
  readonly onReadSlow?: (read: SlowRead) => void;
  readonly onTrace?: (trace: EvoluDbTrace) => void;
}

/**
 * Owners of the database with a route that finished a clean sync round since
 * its worker started. `Settled` routes with `completeAt === null` skipped at
 * least one change, and Evolu exposes only one `skippedError` per route (so an
 * outgoing oversized skip can mask an unreadable incoming change, and a relay
 * can also send a crafted oversized change); require a clean completion.
 */
const completedOwners = (
  state: SyncState | null,
  name: string,
): ReadonlyArray<OwnerId> => {
  const tenant = state?.tenants.find((tenant) => tenant.name === name);
  if (tenant?.type !== "Active") return [];
  return tenant.owners.flatMap((owner) =>
    owner.type === "Writable" &&
    owner.routes.some((route) => route.completeAt !== null)
      ? [owner.ownerId]
      : [],
  );
};

/** Why Evolu must not store the row, or `null` when every value fits its column. */
const rejection = ({ kind, table, row }: Mutation): string | null => {
  const columns = schema[table];
  if (columns === undefined || !isTable(table)) return "unknown table";
  const values: Readonly<Record<string, unknown>> = row;
  for (const [column, type] of Object.entries(columns)) {
    const value = values[column];
    if (value === undefined && kind === "update") continue;
    const result = type["~standard"].validate(
      value === undefined ? null : value,
    );
    if (result instanceof Promise || result.issues !== undefined)
      return `invalid ${column}`;
  }
  const unknown = Object.keys(row).find(
    (column) => column !== "isDeleted" && !(column in columns),
  );
  return unknown === undefined ? null : `unknown column ${unknown}`;
};

// The port tombstones with a boolean; Evolu's mutation takes its SqliteBoolean.
// Evolu throws for an `undefined` column, after it queued the batch's earlier rows.
const toEvoluRow = ({ isDeleted, ...columns }: Mutation["row"]) =>
  Object.fromEntries(
    Object.entries({
      ...columns,
      isDeleted:
        isDeleted === undefined
          ? undefined
          : isDeleted
            ? sqliteTrue
            : sqliteFalse,
    }).filter(([, value]) => value !== undefined),
  );

const tablesOf = (mutations: ReadonlyArray<Mutation>) => [
  ...new Set(mutations.map(({ table }) => table)),
];

const ownerIdsOf = (mutations: ReadonlyArray<Mutation>) => [
  ...new Set(mutations.map(({ owner }) => owner.id)),
];

const formatDeleteOwnerError = (error: DeleteOwnerError): string =>
  error.type === "UnknownError" ? String(error.error) : error.type;

export const createEvoluShardDb = (
  evolu: EvoluRuntime,
  {
    syncState,
    hasEvoluRelay,
    onOwnerDeleted,
    onWriteFailed,
    onWriteApplied,
    onReadSlow,
    onTrace,
  }: EvoluShardDbOptions,
): ShardDb<LinkyDbSchema> => {
  const tableQueries = new Map<string, UntypedQuery>();
  const tableQuery = (table: LinkyTable): UntypedQuery => {
    const cached = tableQueries.get(table);
    if (cached !== undefined) return cached;
    const query = createQuery((db) => db.selectFrom(table).selectAll());
    tableQueries.set(table, query);
    return query;
  };

  // One-row digest so writes do not rescan and diff every live table; `rev` +
  // `ts` catch every write (including older-timestamp syncs and rowid reuse)
  // and `count` catches `deleteOwner` dropping an older shard.
  const tableChangeQueries = new Map<string, UntypedQuery>();
  const tableChangeQuery = (table: LinkyTable): UntypedQuery => {
    const cached = tableChangeQueries.get(table);
    if (cached !== undefined) return cached;
    const query = rawQuery(
      kyselySql<{
        readonly rev: number | null;
        readonly ts: Uint8Array | null;
        readonly count: number;
      }>`(select
        h.rowid as "rev",
        h."timestamp" as "ts",
        (select count(*) from ${kyselySql.table(table)}) as "count"
      from (select 1) as "_"
      left join (
        select rowid, "timestamp"
        from "evolu_history"
        where "table" = ${table}
        order by rowid desc
        limit 1
      ) as "h" on 1 = 1)`,
      "tableChange",
      { prepare: true },
    );
    tableChangeQueries.set(table, query);
    return query;
  };

  // Evolu returns the same result array until the query's rows change.
  const rowsByResult = new WeakMap<object, ReadonlyArray<Row<Columns>>>();
  let syncGeneration = 0;
  let uncachedReloads = 0;
  const freshAtCurrentGen = new Set<UntypedQuery>();
  const inFlightFresh = new Map<
    UntypedQuery,
    Promise<ReadonlyArray<UntypedRow>>
  >();

  const loadQueryFreshWhenStale = (
    query: UntypedQuery,
  ): Promise<ReadonlyArray<UntypedRow>> => {
    if (syncGeneration === 0 || freshAtCurrentGen.has(query))
      return evolu.loadQuery(query);
    const existing = inFlightFresh.get(query);
    if (existing !== undefined) return existing;
    const gen = syncGeneration;
    uncachedReloads += 1;
    const pending = evolu.loadQuery(query, { cache: false }).then(
      (rows) => {
        if (inFlightFresh.get(query) === pending) inFlightFresh.delete(query);
        if (syncGeneration === gen) freshAtCurrentGen.add(query);
        return rows;
      },
      (error: unknown) => {
        if (inFlightFresh.get(query) === pending) inFlightFresh.delete(query);
        throw error;
      },
    );
    inFlightFresh.set(query, pending);
    return pending;
  };

  const loadRows = (
    query: UntypedQuery,
    table: string,
    kind: "table" | "copies" | "copiesWhere" | "oldest" = "table",
  ): Effect.Effect<ReadonlyArray<Row<Columns>>> =>
    Effect.promise(async () => {
      const timed = onReadSlow !== undefined || onTrace !== undefined;
      const uncached = syncGeneration !== 0 && !freshAtCurrentGen.has(query);
      const startMs = timed ? performance.now() : 0;
      const result = await loadQueryFreshWhenStale(query);
      const queryDoneMs = timed ? performance.now() : 0;
      const cached = rowsByResult.get(result);
      const trace = (rows: number, mapMs: number) =>
        onTrace?.({
          _tag: "Read",
          table,
          kind,
          rows,
          queryMs: Math.round(queryDoneMs - startMs),
          mapMs,
          uncached,
        });
      if (cached !== undefined) {
        trace(cached.length, 0);
        if (onReadSlow) {
          const queryMs = Math.round(queryDoneMs - startMs);
          if (queryMs >= SLOW_READ_MS) {
            onReadSlow({
              table,
              rows: cached.length,
              queryMs,
              mapMs: 0,
              durationMs: queryMs,
            });
          }
        }
        return cached;
      }
      const rows = result.flatMap((row: UntypedRow) =>
        isStoredRow(row) ? withChangeTimes(row) : [],
      );
      if (onTrace)
        trace(rows.length, Math.round(performance.now() - queryDoneMs));
      if (onReadSlow) {
        const endMs = performance.now();
        const durationMs = Math.round(endMs - startMs);
        if (durationMs >= SLOW_READ_MS) {
          onReadSlow({
            table,
            rows: rows.length,
            queryMs: Math.round(queryDoneMs - startMs),
            mapMs: Math.round(endMs - queryDoneMs),
            durationMs,
          });
        }
      }
      rowsByResult.set(result, rows);
      return rows;
    });

  // The overloads let the untyped Evolu result satisfy the typed port; the
  // table name was validated against the schema and every row was guarded.
  function readTable<T extends LinkyTable>(
    table: T,
  ): Effect.Effect<ReadonlyArray<Row<LinkyDbSchema[T]>>>;
  function readTable(
    table: string,
  ): Effect.Effect<ReadonlyArray<Row<Columns>>> {
    return isTable(table)
      ? loadRows(tableQuery(table), table)
      : Effect.succeed([]);
  }

  function readCopies<T extends LinkyTable>(
    table: T,
    ids: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyArray<Row<LinkyDbSchema[T]>>>;
  function readCopies(
    table: string,
    ids: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyArray<Row<Columns>>> {
    if (!isTable(table) || ids.length === 0) return Effect.succeed([]);
    return Effect.map(
      Effect.forEach(chunked([...new Set(ids)]), (chunk) =>
        loadRows(
          rawQuery(
            kyselySql<EvoluRow>`(select * from ${kyselySql.table(table)} where "id" in (${kyselySql.join(chunk)}))`,
            "copies",
            { prepare: true },
          ),
          table,
          "copies",
        ),
      ),
      (chunks) => chunks.flat(),
    );
  }

  const copiesWhereQuery = (
    table: LinkyTable,
    column: string,
    values: ReadonlyArray<string>,
    { matchTombstones = false }: CopiesWhereOptions = {},
  ): UntypedQuery => {
    const filter = matchTombstones
      ? kyselySql``
      : kyselySql` and "isDeleted" is not 1`;
    return rawQuery(
      kyselySql<EvoluRow>`(select * from ${kyselySql.table(table)} where "id" in (select "id" from ${kyselySql.table(table)} where ${kyselySql.ref(column)} in (${kyselySql.join(values)})${filter}))`,
      "copies",
    );
  };

  function readCopiesWhere<T extends LinkyTable>(
    table: T,
    column: keyof LinkyDbSchema[T] & string,
    values: ReadonlyArray<string>,
    options?: CopiesWhereOptions,
  ): Effect.Effect<ReadonlyArray<Row<LinkyDbSchema[T]>>>;
  function readCopiesWhere(
    table: string,
    column: string,
    values: ReadonlyArray<string>,
    options?: CopiesWhereOptions,
  ): Effect.Effect<ReadonlyArray<Row<Columns>>> {
    if (!isTable(table) || !isColumnOf(table, column) || values.length === 0)
      return Effect.succeed([]);
    return loadRows(
      copiesWhereQuery(table, column, values, options),
      table,
      "copiesWhere",
    );
  }

  function readOldest<T extends LinkyTable>(
    table: T,
    column: keyof LinkyDbSchema[T] & string,
    values: ReadonlyArray<string>,
    ownerIds: ReadonlyArray<OwnerId>,
    thenBy: keyof LinkyDbSchema[T] & string,
  ): Effect.Effect<ReadonlyArray<Row<LinkyDbSchema[T]>>>;
  function readOldest(
    table: string,
    column: string,
    values: ReadonlyArray<string>,
    ownerIds: ReadonlyArray<OwnerId>,
    thenBy: string,
  ): Effect.Effect<ReadonlyArray<Row<Columns>>> {
    if (
      !isTable(table) ||
      !isColumnOf(table, column) ||
      !isColumnOf(table, thenBy) ||
      ownerIds.length === 0 ||
      values.length === 0
    )
      return Effect.succeed([]);
    return Effect.map(
      Effect.forEach(values, (value) =>
        loadRows(
          rawQuery(
            kyselySql<EvoluRow>`(select * from ${kyselySql.table(table)} where ${kyselySql.ref(column)} = ${value} and "ownerId" in (${kyselySql.join(ownerIds)}) and "createdAt" is not null order by substr("createdAt", 1, 19), ${kyselySql.ref(thenBy)} limit 1)`,
            "oldest",
            { prepare: true },
          ),
          table,
          "oldest",
        ),
      ),
      (perValue) => oldestPerValue(perValue.flat(), column, values, thenBy),
    );
  }

  const readHighest = (
    table: string,
    column: string,
    ownerIds: ReadonlyArray<OwnerId>,
  ): Effect.Effect<ReadonlyMap<string, number>> => {
    if (!isTable(table) || !isColumnOf(table, column) || ownerIds.length === 0)
      return Effect.succeed(new Map());
    const query = createQuery((db) =>
      db
        .selectFrom("evolu_history")
        .select((eb) => ["id", eb.fn.max("value").as("value")])
        .where("ownerId", "in", ownerIds.map(ownerIdToOwnerIdBytes))
        .where("table", "=", table)
        .where("column", "=", column)
        .groupBy("id"),
    );
    return Effect.promise(async () => {
      const highest = new Map<string, number>();
      for (const { id, value } of await loadQueryFreshWhenStale(query))
        if (IdBytes.is(id) && typeof value === "number")
          highest.set(idBytesToId(id), value);
      return highest;
    });
  };

  // Evolu throws for a mutation over the limit, which would split the batch.
  const tooLarge = ({ table, row }: Mutation): boolean =>
    Number(Reflect.apply(evolu.getMutationSize, evolu, [table, row])) >
    maxMutationSize;

  const queue = (mutation: Mutation): Promise<void> =>
    new Promise((resolve, reject) => {
      Reflect.apply(evolu[mutation.kind], evolu, [
        mutation.table,
        toEvoluRow(mutation.row),
        { owner: mutation.owner, onSuccess: resolve, onError: reject },
      ]);
    });

  /**
   * Validates every mutation before queueing any, then queues them all in
   * one synchronous loop, so the batch is stored whole or not at all.
   */
  const mutate = (
    mutations: ReadonlyArray<Mutation>,
  ): Effect.Effect<void, ShardDbError> =>
    Effect.suspend(() => {
      for (const mutation of mutations) {
        const message =
          rejection(mutation) ?? (tooLarge(mutation) ? "too large" : null);
        if (message !== null)
          return Effect.fail(
            new ShardDbError({ table: mutation.table, message }),
          );
      }
      const stored = Promise.all(mutations.map(queue));
      return Effect.tryPromise({
        try: () => stored,
        catch: (error) =>
          new ShardDbError({
            table: tablesOf(mutations).join(","),
            message: String(error),
          }),
      }).pipe(
        Effect.timed,
        Effect.flatMap(([took]) =>
          Effect.sync(() =>
            onWriteApplied?.({
              tables: tablesOf(mutations),
              rows: mutations.length,
              durationMs: Math.round(Duration.toMillis(took)),
            }),
          ),
        ),
        Effect.tapError((error) =>
          Effect.sync(() =>
            onWriteFailed?.({
              tables: tablesOf(mutations),
              ownerIds: ownerIdsOf(mutations),
              rows: mutations.length,
              error: error.message,
            }),
          ),
        ),
      );
    });

  // `evolu_history` keys rows by the owner id's bytes, not its base64url text.
  const ownerUsage = (ownerId: OwnerId): Effect.Effect<OwnerUsage> => {
    const query = createQuery((db) =>
      db
        .selectFrom("evolu_history")
        .select((eb) => [
          eb.fn.count<number>("timestamp").distinct().as("mutations"),
          // A text value as a blob is its UTF-8 bytes; a number casts through its decimal text.
          eb.fn
            .sum<number>(kyselySql`length(cast("value" as blob))`)
            .as("bytes"),
        ])
        .where("ownerId", "=", ownerIdToOwnerIdBytes(ownerId)),
    );
    return Effect.promise(async () => {
      const [first] = await evolu.loadQuery(query);
      return {
        mutations: Number(first?.mutations ?? 0),
        bytes: Number(first?.bytes ?? 0),
      };
    });
  };

  const deleteOwner = (owner: ShardOwner): Effect.Effect<void, ShardDbError> =>
    Effect.tryPromise({
      try: async () => {
        const result = await evolu.deleteOwner(owner);
        if (!result.ok) throw new Error(formatDeleteOwnerError(result.error));
      },
      catch: (error) =>
        new ShardDbError({
          table: "owner",
          message: error instanceof Error ? error.message : String(error),
        }),
    });

  // Every change a sync round stores adds a history row; `ts` catches rowid reuse.
  const historyHeadQuery = rawQuery(
    kyselySql<{ readonly rev: number; readonly ts: Uint8Array }>`(select
      rowid as "rev", "timestamp" as "ts"
      from "evolu_history"
      order by rowid desc
      limit 1)`,
    "historyHead",
  );
  /** The newest history row as SQLite holds it now, or `null` when unknown. */
  const loadHistoryHead = async (): Promise<string | null> => {
    try {
      const [row] = await evolu.loadQuery(historyHeadQuery, { cache: false });
      return row === undefined ? "" : `${String(row.rev)}/${String(row.ts)}`;
    } catch {
      return null;
    }
  };

  const readable = new Set<OwnerId>();
  const usedOwnerCounts = new Map<OwnerId, number>();
  const syncListeners = new Set<() => void>();
  // Every read loads after this, so until the head moves past it no read is stale.
  let knownHead: Promise<string | null> = hasEvoluRelay
    ? loadHistoryHead()
    : Promise.resolve(null);
  let absorbing = false;
  const pendingCompletedOwners = (): ReadonlyArray<OwnerId> =>
    completedOwners(syncState.get(), evolu.name).filter(
      (ownerId) =>
        !readable.has(ownerId) &&
        (usedOwnerCounts.size === 0 || usedOwnerCounts.has(ownerId)),
    );
  const advanceGeneration = (owners: ReadonlyArray<OwnerId>): void => {
    syncGeneration += 1;
    onTrace?.({
      _tag: "SyncGeneration",
      generation: syncGeneration,
      owners,
      uncachedReloads,
    });
    uncachedReloads = 0;
    freshAtCurrentGen.clear();
    inFlightFresh.clear();
  };
  /**
   * Sync state and query refreshes reach the page on separate channels, so a
   * completed owner becomes readable only after an uncached look at the
   * history: a round that stored nothing leaves every cached read valid.
   */
  const absorbCompletedOwners = (): void => {
    if (absorbing) return;
    const completed = pendingCompletedOwners();
    if (completed.length === 0) return;
    absorbing = true;
    const head = loadHistoryHead();
    void Promise.all([knownHead, head]).then(([before, after]) => {
      knownHead = head;
      if (after === null || after !== before) advanceGeneration(completed);
      for (const ownerId of completed) readable.add(ownerId);
      absorbing = false;
      for (const listener of syncListeners) listener();
      absorbCompletedOwners();
    });
  };
  if (hasEvoluRelay) {
    syncState.subscribe(absorbCompletedOwners);
    absorbCompletedOwners();
  }

  const subscribeQuery = (query: UntypedQuery, listener: () => void) =>
    evolu.subscribeQuery(query)(listener);

  return {
    readTable,
    readCopies,
    readCopiesWhere,
    readOldest,
    readHighest,
    mutate,
    subscribe: (table, listener) => {
      if (!isTable(table)) return () => {};
      const query = tableChangeQuery(table);
      const unsubscribe = subscribeQuery(query, listener);
      // Prime the digest so the first unrelated write does not fire every table.
      void evolu.loadQuery(query).catch(() => {});
      return unsubscribe;
    },
    subscribeWhere: (table, column, values, listener, options) => {
      if (!isColumnOf(table, column) || values.length === 0) return () => {};
      return subscribeQuery(
        copiesWhereQuery(table, column, values, options),
        listener,
      );
    },
    // Without relays Evolu syncs nothing and `useOwner` would throw.
    useOwner: (owner: Owner) => {
      if (!hasEvoluRelay) return () => {};
      usedOwnerCounts.set(owner.id, (usedOwnerCounts.get(owner.id) ?? 0) + 1);
      const unuse = evolu.useOwner(owner);
      absorbCompletedOwners();
      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        const count = usedOwnerCounts.get(owner.id) ?? 0;
        if (count <= 1) usedOwnerCounts.delete(owner.id);
        else usedOwnerCounts.set(owner.id, count - 1);
        unuse();
      };
    },
    isOwnerSynced: (ownerId) => readable.has(ownerId),
    subscribeOwnerSync: (listener) => {
      syncListeners.add(listener);
      return () => {
        syncListeners.delete(listener);
      };
    },
    ownerUsage,
    deleteOwner,
    ...(onOwnerDeleted ? { onOwnerDeleted } : {}),
  };
};
