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
  OwnerIdBytes,
  ownerIdBytesToOwnerId,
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
 * Instead of subscribing Evolu to one query per table (which Evolu re-runs on
 * every mutation across the database), the adapter subscribes to a single O(1)
 * `evolu_history` head query, inspects only the new `rowid` slice when it
 * moves, patches per-table caches by changed id, and notifies only listeners of
 * tables that actually changed.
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
  readonly getQueryRows?: (query: UntypedQuery) => QueryRows<EvoluRow>;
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

const validOwnerIds = new Set<string>();
const isValidOwnerId = (value: unknown): value is OwnerId => {
  if (typeof value !== "string") return false;
  if (validOwnerIds.has(value)) return true;
  if (!OwnerIdType.fromUnknown(value).ok) return false;
  validOwnerIds.add(value);
  return true;
};

const isStoredRow = (row: UntypedRow): row is StoredRow =>
  typeof row.id === "string" &&
  isValidOwnerId(row.ownerId) &&
  (row.createdAt === null || typeof row.createdAt === "string") &&
  (row.updatedAt === null || typeof row.updatedAt === "string");

// Evolu leaves `updatedAt` null until a change after the row's first one, and
// Evolu 7 left `createdAt` null on a row an update created; the port promises both times.
const mapStoredRows = (
  result: ReadonlyArray<UntypedRow>,
): ReadonlyArray<Row<Columns>> => {
  const rows: Row<Columns>[] = [];
  for (let i = 0; i < result.length; i += 1) {
    const row = result[i];
    if (row === undefined || !isStoredRow(row)) continue;
    if (row.createdAt !== null && row.updatedAt !== null) {
      rows.push({
        ...row,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      });
      continue;
    }
    const createdAt = row.createdAt ?? row.updatedAt;
    const updatedAt = row.updatedAt ?? row.createdAt;
    if (createdAt !== null && updatedAt !== null) {
      rows.push({ ...row, createdAt, updatedAt });
    }
  }
  return rows;
};

// Keeps one `in` list's bound parameters far below SQLite's limit.
const ID_CHUNK = 500;
const HISTORY_DELTA_LIMIT = 200;
const PATCH_ID_LIMIT = 50;

const chunked = <A>(items: ReadonlyArray<A>): ReadonlyArray<ReadonlyArray<A>> =>
  Array.from({ length: Math.ceil(items.length / ID_CHUNK) }, (_, index) =>
    items.slice(index * ID_CHUNK, (index + 1) * ID_CHUNK),
  );

const compareBytes = (a: Uint8Array, b: Uint8Array): number => {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return a.length - b.length;
};

const sameBytes = (a: Uint8Array | null, b: Uint8Array | null): boolean => {
  if (a === b) return true;
  if (a === null || b === null || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
};

const sameRow = (a: Row<Columns>, b: Row<Columns>): boolean => {
  if (a === b) return true;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (let i = 0; i < aKeys.length; i += 1) {
    const key = aKeys[i]!;
    if (!Object.is(a[key], b[key])) return false;
  }
  return true;
};

const sameRowList = (
  a: ReadonlyArray<Row<Columns>>,
  b: ReadonlyArray<Row<Columns>>,
): boolean => {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (!sameRow(a[i]!, b[i]!)) return false;
  }
  return true;
};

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
  for (const column in row) {
    if (column !== "isDeleted" && !(column in columns))
      return `unknown column ${column}`;
  }
  return null;
};

// The port tombstones with a boolean; Evolu's mutation takes its SqliteBoolean.
// Evolu throws for an `undefined` column, after it queued the batch's earlier rows.
const toEvoluRow = (row: Mutation["row"]): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const key in row) {
    if (key === "isDeleted") continue;
    const value = row[key];
    if (value !== undefined) out[key] = value;
  }
  if (row.isDeleted !== undefined)
    out.isDeleted = row.isDeleted ? sqliteTrue : sqliteFalse;
  return out;
};

const tablesOf = (mutations: ReadonlyArray<Mutation>) => [
  ...new Set(mutations.map(({ table }) => table)),
];

const ownerIdsOf = (mutations: ReadonlyArray<Mutation>) => [
  ...new Set(mutations.map(({ owner }) => owner.id)),
];

const formatDeleteOwnerError = (error: DeleteOwnerError): string =>
  error.type === "UnknownError" ? String(error.error) : error.type;

interface CachedTable {
  readonly byId: Map<string, ReadonlyArray<Row<Columns>>>;
  rows: ReadonlyArray<Row<Columns>> | null;
}

const buildCachedTable = (rows: ReadonlyArray<Row<Columns>>): CachedTable => {
  const byId = new Map<string, Row<Columns>[]>();
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!;
    const existing = byId.get(row.id);
    if (existing !== undefined) existing.push(row);
    else byId.set(row.id, [row]);
  }
  return { byId, rows };
};

const flattenCachedTable = (
  cached: CachedTable,
): ReadonlyArray<Row<Columns>> => {
  if (cached.rows !== null) return cached.rows;
  const rows: Row<Columns>[] = [];
  for (const copies of cached.byId.values()) {
    for (let i = 0; i < copies.length; i += 1) rows.push(copies[i]!);
  }
  cached.rows = rows;
  return rows;
};

interface WhereSubscription {
  readonly table: LinkyTable;
  readonly cacheKey: string;
  readonly query: UntypedQuery;
  readonly listener: () => void;
  lastRows: ReadonlyArray<Row<Columns>> | null;
  active: boolean;
}

interface CachedOwnerUsage {
  maxTs: Uint8Array;
  mutations: number;
  bytes: number;
}

const whereCacheKey = (
  table: LinkyTable,
  column: string,
  values: ReadonlyArray<string>,
  matchTombstones: boolean,
): string =>
  `${table}\0${column}\0${matchTombstones ? "1" : "0"}\0${values.join("\0")}`;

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
  const hasLiveHistory = typeof evolu.getQueryRows === "function";

  const tableQueries = new Map<string, UntypedQuery>();
  const tableQuery = (table: LinkyTable): UntypedQuery => {
    const cached = tableQueries.get(table);
    if (cached !== undefined) return cached;
    const query = createQuery((db) => db.selectFrom(table).selectAll());
    tableQueries.set(table, query);
    return query;
  };

  // Single O(1) history-head query: every local mutation, cross-tab write and
  // synced change advances `rowid` (or changes `ts` on rowid reuse).
  const historyHeadQuery = rawQuery(
    kyselySql<{ readonly rev: number; readonly ts: Uint8Array }>`(select
      rowid as "rev", "timestamp" as "ts"
      from "evolu_history"
      order by rowid desc
      limit 1)`,
    "historyHead",
    { prepare: true },
  );

  // Evolu returns the same result array until the query's rows change.
  const rowsByResult = new WeakMap<object, ReadonlyArray<Row<Columns>>>();
  let syncGeneration = 0;
  let uncachedReloads = 0;
  const freshAtCurrentGen = new Set<UntypedQuery>();
  const inFlightFresh = new Map<
    UntypedQuery,
    Promise<ReadonlyArray<UntypedRow>>
  >();

  // Incremental per-table cache and single-subscription dispatcher (active on real Evolu runtimes).
  const tableCache = new Map<LinkyTable, CachedTable>();
  const copiesCache = new Map<
    LinkyTable,
    Map<string, ReadonlyArray<Row<Columns>>>
  >();
  const dirtyIdsByTable = new Map<LinkyTable, Set<string>>();
  const inFlightTableLoad = new Map<
    LinkyTable,
    Promise<ReadonlyArray<Row<Columns>>>
  >();
  const compiledCopiesWhere = new Map<string, UntypedQuery>();
  const copiesWhereCache = new Map<
    string,
    { readonly table: LinkyTable; readonly rows: ReadonlyArray<Row<Columns>> }
  >();
  const highestCache = new Map<
    string,
    {
      readonly table: LinkyTable;
      readonly column: string;
      readonly owners: ReadonlySet<OwnerId>;
      values: ReadonlyMap<string, number>;
    }
  >();
  const ownerUsageCache = new Map<OwnerId, CachedOwnerUsage>();
  const tableListeners = new Map<LinkyTable, Set<() => void>>();
  const whereListeners = new Map<LinkyTable, Set<WhereSubscription>>();

  let historySubscribed = false;
  let headInitialized = false;
  let headInitPromise: Promise<void> | null = null;
  let appliedRev = 0;
  let appliedTs: Uint8Array | null = null;
  let hasLatestHead = false;
  let latestRev = 0;
  let latestTs: Uint8Array | null = null;
  let syncInFlight: Promise<void> | null = null;
  let syncDirty = false;
  let syncForceHead = false;

  const invalidateHighestCacheForTable = (table: LinkyTable): void => {
    for (const [key, entry] of highestCache) {
      if (entry.table === table) highestCache.delete(key);
    }
  };

  const markTableIdsDirty = (
    table: LinkyTable,
    ids: Iterable<string>,
  ): void => {
    invalidateWhereCacheForTable(table);
    invalidateHighestCacheForTable(table);
    const tableCopies = copiesCache.get(table);
    let dirty = tableCache.has(table) ? dirtyIdsByTable.get(table) : undefined;
    for (const id of ids) {
      tableCopies?.delete(id);
      if (!tableCache.has(table)) continue;
      if (dirty === undefined) {
        dirty = new Set<string>();
        dirtyIdsByTable.set(table, dirty);
      }
      dirty.add(id);
    }
    if (dirty !== undefined && dirty.size > PATCH_ID_LIMIT) {
      tableCache.delete(table);
      dirtyIdsByTable.delete(table);
    }
  };

  const parseHeadRow = (
    row: UntypedRow | undefined,
  ): { readonly rev: number; readonly ts: Uint8Array | null } => {
    if (row === undefined) return { rev: 0, ts: null };
    const rev = typeof row.rev === "number" ? row.rev : Number(row.rev ?? 0);
    const ts = row.ts instanceof Uint8Array ? row.ts : null;
    return { rev, ts };
  };

  const invalidateWhereCacheForTable = (table: LinkyTable): void => {
    for (const [key, entry] of copiesWhereCache) {
      if (entry.table === table) copiesWhereCache.delete(key);
    }
  };

  const invokeListener = (listener: () => void): void => {
    try {
      listener();
    } catch {
      console.error("[linksync] subscriber failed");
    }
  };

  const notifyTableListeners = (tables: Iterable<LinkyTable>): void => {
    for (const table of tables) {
      const listeners = tableListeners.get(table);
      if (listeners === undefined) continue;
      for (const listener of [...listeners]) invokeListener(listener);
    }
  };

  const refreshWhereListeners = async (
    tables: Iterable<LinkyTable>,
  ): Promise<void> => {
    const byKey = new Map<string, WhereSubscription[]>();
    for (const table of tables) {
      const subs = whereListeners.get(table);
      if (subs === undefined || subs.size === 0) continue;
      for (const sub of subs) {
        if (!sub.active) continue;
        const list = byKey.get(sub.cacheKey);
        if (list !== undefined) list.push(sub);
        else byKey.set(sub.cacheKey, [sub]);
      }
    }
    if (byKey.size === 0) return;
    await Promise.all(
      [...byKey.values()].map(async (subs) => {
        const first = subs[0]!;
        const raw = await evolu.loadQuery(first.query, { cache: false });
        const nextRows = mapStoredRows(raw);
        copiesWhereCache.set(first.cacheKey, {
          table: first.table,
          rows: nextRows,
        });
        for (const sub of subs) {
          if (!sub.active) continue;
          const prev = sub.lastRows;
          sub.lastRows = nextRows;
          if (prev === null || !sameRowList(prev, nextRows))
            invokeListener(sub.listener);
        }
      }),
    );
  };

  const ensureHeadInitialized = (): Promise<void> => {
    if (!hasLiveHistory || headInitialized) return Promise.resolve();
    if (headInitPromise !== null) return headInitPromise;
    headInitPromise = evolu
      .loadQuery(historyHeadQuery, { cache: false })
      .then((rows) => {
        const head = parseHeadRow(rows[0]);
        appliedRev = head.rev;
        appliedTs = head.ts;
        if (!hasLatestHead) {
          latestRev = head.rev;
          latestTs = head.ts;
          hasLatestHead = true;
        }
        headInitialized = true;
        headInitPromise = null;
        if (latestRev !== appliedRev || !sameBytes(latestTs, appliedTs)) {
          void runHistorySync();
        }
      })
      .catch(() => {
        headInitPromise = null;
      });
    return headInitPromise;
  };

  const ensureHistorySubscribed = (): void => {
    if (!hasLiveHistory || historySubscribed) return;
    historySubscribed = true;
    evolu.subscribeQuery(historyHeadQuery)(() => {
      const rows = evolu.getQueryRows?.(historyHeadQuery);
      if (rows === undefined) return;
      const head = parseHeadRow(rows[0]);
      latestRev = head.rev;
      latestTs = head.ts;
      hasLatestHead = true;
      if (!headInitialized) {
        void ensureHeadInitialized();
        return;
      }
      if (latestRev !== appliedRev || !sameBytes(latestTs, appliedTs)) {
        void runHistorySync();
      }
    });
  };

  const resetAllLiveCaches = (): void => {
    tableCache.clear();
    copiesCache.clear();
    dirtyIdsByTable.clear();
    copiesWhereCache.clear();
    highestCache.clear();
    ownerUsageCache.clear();
  };

  const syncHistoryOnce = async (forceReadHead: boolean): Promise<void> => {
    await ensureHeadInitialized();
    let targetRev = latestRev;
    let targetTs = latestTs;
    if (forceReadHead || !hasLatestHead) {
      const rows = await evolu.loadQuery(historyHeadQuery, { cache: false });
      const head = parseHeadRow(rows[0]);
      targetRev = head.rev;
      targetTs = head.ts;
      latestRev = head.rev;
      latestTs = head.ts;
      hasLatestHead = true;
    }
    if (targetRev === appliedRev && sameBytes(targetTs, appliedTs)) return;

    if (targetRev > appliedRev) {
      const fromRev = appliedRev;
      const deltaRows = await evolu.loadQuery(
        rawQuery(
          kyselySql<{
            readonly table: string;
            readonly id: Uint8Array;
            readonly ownerId: Uint8Array;
            readonly minTs: Uint8Array;
            readonly maxTs: Uint8Array;
            readonly mutations: number;
            readonly bytes: number | null;
          }>`(select "table", "id", "ownerId",
              min("timestamp") as "minTs",
              max("timestamp") as "maxTs",
              count(distinct "timestamp") as "mutations",
              sum(length(cast("value" as blob))) as "bytes"
            from "evolu_history"
            where rowid > ${fromRev} and rowid <= ${targetRev}
            group by "table", "id", "ownerId"
            limit ${HISTORY_DELTA_LIMIT + 1})`,
          "historyDelta",
          { prepare: true },
        ),
        { cache: false },
      );
      appliedRev = targetRev;
      appliedTs = targetTs;

      if (deltaRows.length <= HISTORY_DELTA_LIMIT) {
        const idsByTable = new Map<LinkyTable, Set<string>>();
        const ownerDeltas = new Map<
          OwnerId,
          {
            minTs: Uint8Array | null;
            maxTs: Uint8Array | null;
            mutations: number;
            bytes: number;
          }
        >();
        for (let i = 0; i < deltaRows.length; i += 1) {
          const row = deltaRows[i]!;
          const table = row.table;
          if (typeof table === "string" && isTable(table)) {
            if (IdBytes.is(row.id)) {
              const id = idBytesToId(row.id);
              let ids = idsByTable.get(table);
              if (ids === undefined) {
                ids = new Set<string>();
                idsByTable.set(table, ids);
              }
              ids.add(id);
            }
          }
          if (OwnerIdBytes.is(row.ownerId)) {
            const ownerId = ownerIdBytesToOwnerId(row.ownerId);
            const cachedUsage = ownerUsageCache.get(ownerId);
            if (cachedUsage !== undefined) {
              let delta = ownerDeltas.get(ownerId);
              if (delta === undefined) {
                delta = { minTs: null, maxTs: null, mutations: 0, bytes: 0 };
                ownerDeltas.set(ownerId, delta);
              }
              const rowMin = row.minTs instanceof Uint8Array ? row.minTs : null;
              const rowMax = row.maxTs instanceof Uint8Array ? row.maxTs : null;
              if (
                rowMin !== null &&
                (delta.minTs === null || compareBytes(rowMin, delta.minTs) < 0)
              )
                delta.minTs = rowMin;
              if (
                rowMax !== null &&
                (delta.maxTs === null || compareBytes(rowMax, delta.maxTs) > 0)
              )
                delta.maxTs = rowMax;
              delta.mutations += Number(row.mutations ?? 0);
              delta.bytes += Number(row.bytes ?? 0);
            }
          }
        }
        for (const [ownerId, delta] of ownerDeltas) {
          const cachedUsage = ownerUsageCache.get(ownerId);
          if (cachedUsage === undefined) continue;
          if (
            delta.minTs !== null &&
            delta.maxTs !== null &&
            compareBytes(delta.minTs, cachedUsage.maxTs) > 0
          ) {
            cachedUsage.mutations += delta.mutations;
            cachedUsage.bytes += delta.bytes;
            cachedUsage.maxTs = delta.maxTs;
          } else {
            ownerUsageCache.delete(ownerId);
          }
        }
        const changedTables = [...idsByTable.keys()];
        for (const [table, ids] of idsByTable) {
          markTableIdsDirty(table, ids);
        }
        notifyTableListeners(changedTables);
        await refreshWhereListeners(changedTables);
        return;
      }

      // Large bulk sync / ingest: invalidate only tables present in the slice.
      const tableRows = await evolu.loadQuery(
        rawQuery(
          kyselySql<{ readonly table: string }>`(select distinct "table"
            from "evolu_history"
            where rowid > ${fromRev} and rowid <= ${targetRev})`,
          "historyTables",
          { prepare: true },
        ),
        { cache: false },
      );
      ownerUsageCache.clear();
      const changedTables: LinkyTable[] = [];
      for (const row of tableRows) {
        if (typeof row.table !== "string" || !isTable(row.table)) continue;
        changedTables.push(row.table);
        tableCache.delete(row.table);
        copiesCache.delete(row.table);
        dirtyIdsByTable.delete(row.table);
        invalidateWhereCacheForTable(row.table);
        invalidateHighestCacheForTable(row.table);
      }
      notifyTableListeners(changedTables);
      await refreshWhereListeners(changedTables);
      return;
    }

    // History shrunk or rowid was reused (e.g. cross-tab deleteOwner + rewrite).
    appliedRev = targetRev;
    appliedTs = targetTs;
    resetAllLiveCaches();
    const allSubscribed = new Set<LinkyTable>([
      ...tableListeners.keys(),
      ...whereListeners.keys(),
    ]);
    notifyTableListeners(allSubscribed);
    await refreshWhereListeners(allSubscribed);
  };

  const runHistorySync = (forceReadHead = false): Promise<void> => {
    if (!hasLiveHistory) return Promise.resolve();
    if (forceReadHead) syncForceHead = true;
    syncDirty = true;
    if (syncInFlight !== null) return syncInFlight;
    syncInFlight = (async () => {
      try {
        while (syncDirty) {
          syncDirty = false;
          const readHead = syncForceHead;
          syncForceHead = false;
          await syncHistoryOnce(readHead);
        }
      } finally {
        syncInFlight = null;
      }
    })();
    return syncInFlight;
  };

  const ensureHistorySynced = async (): Promise<void> => {
    if (!hasLiveHistory) return;
    ensureHistorySubscribed();
    if (!headInitialized) await ensureHeadInitialized();
    if (syncInFlight !== null) await syncInFlight;
    if (
      hasLatestHead &&
      (latestRev !== appliedRev || !sameBytes(latestTs, appliedTs))
    ) {
      await runHistorySync();
    }
  };

  const dropOwnerFromTableCache = (
    ownerId: OwnerId,
    tables?: ReadonlyArray<LinkyTable>,
  ): ReadonlyArray<LinkyTable> => {
    const affected: LinkyTable[] = [];
    const targetTables = tables ?? [...tableCache.keys()];
    for (const table of targetTables) {
      const cached = tableCache.get(table);
      if (cached === undefined) continue;
      let removedAny = false;
      for (const [id, copies] of cached.byId) {
        let kept: Row<Columns>[] | null = null;
        for (let i = 0; i < copies.length; i += 1) {
          const copy = copies[i]!;
          if (copy.ownerId === ownerId) {
            if (kept === null) kept = copies.slice(0, i);
            removedAny = true;
          } else if (kept !== null) {
            kept.push(copy);
          }
        }
        if (kept !== null) {
          if (kept.length === 0) cached.byId.delete(id);
          else cached.byId.set(id, kept);
        }
      }
      if (removedAny) {
        cached.rows = null;
        affected.push(table);
      }
    }
    return affected;
  };

  if (hasLiveHistory && onOwnerDeleted !== undefined) {
    onOwnerDeleted((ownerId) => {
      ownerUsageCache.delete(ownerId);
      const affectedCached = dropOwnerFromTableCache(ownerId);
      const notifySet = new Set<LinkyTable>(affectedCached);
      for (const table of tableListeners.keys()) {
        if (!tableCache.has(table)) notifySet.add(table);
      }
      for (const table of whereListeners.keys()) {
        if (!tableCache.has(table)) {
          invalidateWhereCacheForTable(table);
          notifySet.add(table);
        }
      }
      for (const table of affectedCached) {
        copiesCache.delete(table);
        invalidateWhereCacheForTable(table);
        invalidateHighestCacheForTable(table);
      }
      for (const [key, entry] of highestCache) {
        if (entry.owners.has(ownerId)) highestCache.delete(key);
      }
      for (const table of copiesCache.keys()) {
        if (!tableCache.has(table)) copiesCache.delete(table);
      }
      notifyTableListeners(notifySet);
      void refreshWhereListeners(notifySet);
      void runHistorySync(true);
    });
  }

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

  const reportReadTiming = (
    table: string,
    kind: "table" | "copies" | "copiesWhere" | "oldest",
    rows: number,
    queryMs: number,
    mapMs: number,
    uncached: boolean,
  ): void => {
    onTrace?.({
      _tag: "Read",
      table,
      kind,
      rows,
      queryMs,
      mapMs,
      uncached,
    });
    if (onReadSlow) {
      const durationMs = queryMs + mapMs;
      if (durationMs >= SLOW_READ_MS) {
        onReadSlow({
          table,
          rows,
          queryMs,
          mapMs,
          durationMs,
        });
      }
    }
  };

  const loadRows = (
    query: UntypedQuery,
    table: string,
    kind: "table" | "copies" | "copiesWhere" | "oldest" = "table",
    forceUncached = false,
  ): Effect.Effect<ReadonlyArray<Row<Columns>>> =>
    Effect.promise(async () => {
      const timed = onReadSlow !== undefined || onTrace !== undefined;
      const uncached =
        forceUncached ||
        (syncGeneration !== 0 && !freshAtCurrentGen.has(query));
      const startMs = timed ? performance.now() : 0;
      const result = forceUncached
        ? await evolu.loadQuery(query, { cache: false })
        : await loadQueryFreshWhenStale(query);
      const queryDoneMs = timed ? performance.now() : 0;
      const cached = rowsByResult.get(result);
      if (cached !== undefined) {
        if (timed) {
          reportReadTiming(
            table,
            kind,
            cached.length,
            Math.round(queryDoneMs - startMs),
            0,
            uncached,
          );
        }
        return cached;
      }
      const rows = mapStoredRows(result);
      if (timed) {
        const endMs = performance.now();
        reportReadTiming(
          table,
          kind,
          rows.length,
          Math.round(queryDoneMs - startMs),
          Math.round(endMs - queryDoneMs),
          uncached,
        );
      }
      rowsByResult.set(result, rows);
      return rows;
    });

  const queryCopiesByIds = async (
    table: LinkyTable,
    ids: ReadonlyArray<string>,
    forceUncached: boolean,
  ): Promise<ReadonlyArray<Row<Columns>>> => {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return [];
    const chunks = chunked(unique);
    const results = await Promise.all(
      chunks.map((chunk) =>
        Effect.runPromise(
          loadRows(
            rawQuery(
              kyselySql<EvoluRow>`(select * from ${kyselySql.table(table)} where "id" in (${kyselySql.join(chunk)}))`,
              "copies",
              { prepare: true },
            ),
            table,
            "copies",
            forceUncached,
          ),
        ),
      ),
    );
    return results.length === 1 ? results[0]! : results.flat();
  };

  const loadCachedTable = async (
    table: LinkyTable,
  ): Promise<ReadonlyArray<Row<Columns>>> => {
    await ensureHistorySynced();
    const inFlight = inFlightTableLoad.get(table);
    if (inFlight !== undefined) return inFlight;

    const existing = tableCache.get(table);
    const dirty = dirtyIdsByTable.get(table);
    if (existing !== undefined && (dirty === undefined || dirty.size === 0)) {
      const rows = flattenCachedTable(existing);
      if (onTrace !== undefined) {
        onTrace({
          _tag: "Read",
          table,
          kind: "table",
          rows: rows.length,
          queryMs: 0,
          mapMs: 0,
          uncached: false,
        });
      }
      return rows;
    }

    const run = async (): Promise<ReadonlyArray<Row<Columns>>> => {
      while (true) {
        const cached = tableCache.get(table);
        const pendingDirty = dirtyIdsByTable.get(table);
        if (cached === undefined) {
          dirtyIdsByTable.delete(table);
          const loaded = await Effect.runPromise(
            loadRows(tableQuery(table), table, "table", true),
          );
          tableCache.set(table, buildCachedTable(loaded));
          copiesCache.delete(table);
          const arrivedDirty = dirtyIdsByTable.get(table);
          if (arrivedDirty === undefined || arrivedDirty.size === 0)
            return loaded;
          continue;
        }
        if (pendingDirty === undefined || pendingDirty.size === 0) {
          return flattenCachedTable(cached);
        }
        const idsToPatch = [...pendingDirty];
        pendingDirty.clear();
        const freshRows = await queryCopiesByIds(table, idsToPatch, true);
        if (tableCache.get(table) !== cached) continue;
        const freshById = new Map<string, Row<Columns>[]>();
        for (let i = 0; i < freshRows.length; i += 1) {
          const row = freshRows[i]!;
          const list = freshById.get(row.id);
          if (list !== undefined) list.push(row);
          else freshById.set(row.id, [row]);
        }
        for (let i = 0; i < idsToPatch.length; i += 1) {
          const id = idsToPatch[i]!;
          const next = freshById.get(id);
          if (next !== undefined) cached.byId.set(id, next);
          else cached.byId.delete(id);
        }
        cached.rows = null;
        if (pendingDirty.size === 0) return flattenCachedTable(cached);
      }
    };

    const task = run().finally(() => {
      if (inFlightTableLoad.get(table) === task)
        inFlightTableLoad.delete(table);
    });
    inFlightTableLoad.set(table, task);
    return task;
  };

  // The overloads let the untyped Evolu result satisfy the typed port; the
  // table name was validated against the schema and every row was guarded.
  function readTable<T extends LinkyTable>(
    table: T,
  ): Effect.Effect<ReadonlyArray<Row<LinkyDbSchema[T]>>>;
  function readTable(
    table: string,
  ): Effect.Effect<ReadonlyArray<Row<Columns>>> {
    if (!isTable(table)) return Effect.succeed([]);
    if (!hasLiveHistory) return loadRows(tableQuery(table), table);
    return Effect.promise(() => loadCachedTable(table));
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
    if (!hasLiveHistory) {
      return Effect.promise(() => queryCopiesByIds(table, ids, false));
    }
    return Effect.promise(async () => {
      await ensureHistorySynced();
      const inFlight = inFlightTableLoad.get(table);
      if (inFlight !== undefined) await inFlight;
      if (tableCache.has(table)) {
        const dirty = dirtyIdsByTable.get(table);
        if (dirty !== undefined && dirty.size > 0) {
          await loadCachedTable(table);
        }
        const cached = tableCache.get(table);
        if (cached !== undefined) {
          const seen = ids.length > 1 ? new Set<string>() : null;
          const out: Row<Columns>[] = [];
          for (let i = 0; i < ids.length; i += 1) {
            const id = ids[i]!;
            if (seen !== null) {
              if (seen.has(id)) continue;
              seen.add(id);
            }
            const copies = cached.byId.get(id);
            if (copies === undefined) continue;
            for (let j = 0; j < copies.length; j += 1) out.push(copies[j]!);
          }
          return out;
        }
      }
      let perId = copiesCache.get(table);
      if (perId === undefined) {
        perId = new Map<string, ReadonlyArray<Row<Columns>>>();
        copiesCache.set(table, perId);
      }
      // Capture hits before any await so a concurrent cache clear cannot drop them from this call.
      const uniqueIds = ids.length === 1 ? ids : [...new Set(ids)];
      const hits = new Map<string, ReadonlyArray<Row<Columns>>>();
      const missing: string[] = [];
      for (let i = 0; i < uniqueIds.length; i += 1) {
        const id = uniqueIds[i]!;
        const cached = perId.get(id);
        if (cached !== undefined) hits.set(id, cached);
        else missing.push(id);
      }
      if (missing.length > 0) {
        const loaded = await queryCopiesByIds(table, missing, true);
        const byId = new Map<string, Row<Columns>[]>();
        for (let i = 0; i < loaded.length; i += 1) {
          const row = loaded[i]!;
          const list = byId.get(row.id);
          if (list !== undefined) list.push(row);
          else byId.set(row.id, [row]);
        }
        if (perId.size + missing.length > 2000) perId.clear();
        for (let i = 0; i < missing.length; i += 1) {
          const id = missing[i]!;
          const copies = byId.get(id) ?? [];
          hits.set(id, copies);
          perId.set(id, copies);
        }
      }
      const out: Row<Columns>[] = [];
      for (let i = 0; i < uniqueIds.length; i += 1) {
        const copies = hits.get(uniqueIds[i]!);
        if (copies === undefined) continue;
        for (let j = 0; j < copies.length; j += 1) out.push(copies[j]!);
      }
      return out;
    });
  }

  const copiesWhereQuery = (
    table: LinkyTable,
    column: string,
    values: ReadonlyArray<string>,
    { matchTombstones = false }: CopiesWhereOptions = {},
  ): { readonly key: string; readonly query: UntypedQuery } => {
    const key = whereCacheKey(table, column, values, matchTombstones);
    const cached = compiledCopiesWhere.get(key);
    if (cached !== undefined) return { key, query: cached };
    const filter = matchTombstones
      ? kyselySql``
      : kyselySql` and "isDeleted" is not 1`;
    const query = rawQuery(
      kyselySql<EvoluRow>`(select * from ${kyselySql.table(table)} where "id" in (select "id" from ${kyselySql.table(table)} where ${kyselySql.ref(column)} in (${kyselySql.join(values)})${filter}))`,
      "copies",
      { prepare: true },
    );
    compiledCopiesWhere.set(key, query);
    return { key, query };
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
    const { key, query } = copiesWhereQuery(table, column, values, options);
    if (!hasLiveHistory) return loadRows(query, table, "copiesWhere");
    return Effect.promise(async () => {
      await ensureHistorySynced();
      const cached = copiesWhereCache.get(key);
      if (cached !== undefined) return cached.rows;
      const rows = await Effect.runPromise(
        loadRows(query, table, "copiesWhere", true),
      );
      copiesWhereCache.set(key, { table, rows });
      return rows;
    });
  }

  const oldestQuery = (
    table: LinkyTable,
    column: string,
    value: string,
    ownerIds: ReadonlyArray<OwnerId>,
    thenBy: string,
  ): UntypedQuery =>
    rawQuery(
      kyselySql<EvoluRow>`(select * from ${kyselySql.table(table)} where ${kyselySql.ref(column)} = ${value} and "ownerId" in (${kyselySql.join(ownerIds)}) and "createdAt" is not null order by substr("createdAt", 1, 19), ${kyselySql.ref(thenBy)} limit 1)`,
      "oldest",
      { prepare: true },
    );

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
    const queryAll = (forceUncached: boolean) =>
      Effect.map(
        Effect.forEach(
          values,
          (value) =>
            loadRows(
              oldestQuery(table, column, value, ownerIds, thenBy),
              table,
              "oldest",
              forceUncached,
            ),
          { concurrency: "unbounded" },
        ),
        (perValue) => oldestPerValue(perValue.flat(), column, values, thenBy),
      );
    if (hasLiveHistory && tableCache.has(table)) {
      return Effect.promise(async () => {
        await ensureHistorySynced();
        const dirty = dirtyIdsByTable.get(table);
        const cached = tableCache.get(table);
        if (cached !== undefined && (dirty === undefined || dirty.size === 0)) {
          const allowedOwners = new Set<OwnerId>(ownerIds);
          const rows = flattenCachedTable(cached);
          const filtered: Row<Columns>[] = [];
          for (let i = 0; i < rows.length; i += 1) {
            const row = rows[i]!;
            if (allowedOwners.has(row.ownerId)) filtered.push(row);
          }
          return oldestPerValue(filtered, column, values, thenBy);
        }
        return Effect.runPromise(queryAll(true));
      });
    }
    return queryAll(false);
  }

  const readHighest = (
    table: string,
    column: string,
    ownerIds: ReadonlyArray<OwnerId>,
  ): Effect.Effect<ReadonlyMap<string, number>> => {
    if (!isTable(table) || !isColumnOf(table, column) || ownerIds.length === 0)
      return Effect.succeed(new Map());
    const cacheKey = `${table}\0${column}\0${ownerIds.join(",")}`;
    const query = createQuery((db) =>
      db
        .selectFrom("evolu_history")
        .select((eb) => ["id", eb.fn.max("value").as("value")])
        .where("ownerId", "in", ownerIds.map(ownerIdToOwnerIdBytes))
        .where("table", "=", table)
        .where("column", "=", column)
        .groupBy("id"),
    );
    if (!hasLiveHistory) {
      return Effect.promise(async () => {
        const highest = new Map<string, number>();
        for (const { id, value } of await loadQueryFreshWhenStale(query))
          if (IdBytes.is(id) && typeof value === "number")
            highest.set(idBytesToId(id), value);
        return highest;
      });
    }
    return Effect.promise(async () => {
      await ensureHistorySynced();
      const cached = highestCache.get(cacheKey);
      if (cached !== undefined) return cached.values;
      const highest = new Map<string, number>();
      for (const { id, value } of await evolu.loadQuery(query, {
        cache: false,
      }))
        if (IdBytes.is(id) && typeof value === "number")
          highest.set(idBytesToId(id), value);
      highestCache.set(cacheKey, {
        table,
        column,
        owners: new Set(ownerIds),
        values: highest,
      });
      return highest;
    });
  };

  // Evolu throws for a mutation over the limit, which would split the batch.
  const tooLarge = ({ table, row }: Mutation): boolean =>
    Number(Reflect.apply(evolu.getMutationSize, evolu, [table, row])) >
    maxMutationSize;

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
      const evoluRows = mutations.map((mutation) => toEvoluRow(mutation.row));
      if (hasLiveHistory) ensureHistorySubscribed();
      const stored = Promise.all(
        mutations.map(
          (mutation, index) =>
            new Promise<void>((resolve, reject) => {
              Reflect.apply(evolu[mutation.kind], evolu, [
                mutation.table,
                evoluRows[index],
                { owner: mutation.owner, onSuccess: resolve, onError: reject },
              ]);
            }),
        ),
      );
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
          Effect.promise(async () => {
            if (hasLiveHistory) {
              const byTable = new Map<LinkyTable, string[]>();
              for (let i = 0; i < mutations.length; i += 1) {
                const mutation = mutations[i]!;
                if (!isTable(mutation.table)) continue;
                const list = byTable.get(mutation.table);
                if (list !== undefined) list.push(mutation.row.id);
                else byTable.set(mutation.table, [mutation.row.id]);
              }
              for (const [table, ids] of byTable) markTableIdsDirty(table, ids);
              await ensureHistorySynced();
            }
            onWriteApplied?.({
              tables: tablesOf(mutations),
              rows: mutations.length,
              durationMs: Math.round(Duration.toMillis(took)),
            });
          }),
        ),
        Effect.tapError((error) =>
          Effect.sync(() => {
            onWriteFailed?.({
              tables: tablesOf(mutations),
              ownerIds: ownerIdsOf(mutations),
              rows: mutations.length,
              error: error.message,
            });
          }),
        ),
      );
    });

  // `evolu_history` keys rows by the owner id's bytes, not its base64url text.
  const ownerUsage = (ownerId: OwnerId): Effect.Effect<OwnerUsage> =>
    Effect.promise(async () => {
      if (hasLiveHistory) {
        await ensureHistorySynced();
        const cached = ownerUsageCache.get(ownerId);
        if (cached !== undefined) {
          return { mutations: cached.mutations, bytes: cached.bytes };
        }
      }
      const ownerBytes = ownerIdToOwnerIdBytes(ownerId);
      const fullQuery = rawQuery(
        kyselySql<{
          readonly maxTs: Uint8Array | null;
          readonly mutations: number;
          readonly bytes: number | null;
        }>`(select
          max("timestamp") as "maxTs",
          count(distinct "timestamp") as "mutations",
          sum(length(cast("value" as blob))) as "bytes"
        from "evolu_history"
        where "ownerId" = ${ownerBytes})`,
        "ownerUsage",
        { prepare: true },
      );
      const [first] = await evolu.loadQuery(
        fullQuery,
        hasLiveHistory ? { cache: false } : undefined,
      );
      const mutations = Number(first?.mutations ?? 0);
      const bytes = Number(first?.bytes ?? 0);
      if (hasLiveHistory && first?.maxTs instanceof Uint8Array) {
        ownerUsageCache.set(ownerId, {
          maxTs: first.maxTs,
          mutations,
          bytes,
        });
      }
      return { mutations, bytes };
    });

  const deleteOwner = (owner: ShardOwner): Effect.Effect<void, ShardDbError> =>
    Effect.tryPromise({
      try: async () => {
        let affectedTables: LinkyTable[] = [];
        if (hasLiveHistory) {
          await ensureHistorySynced();
          const ownerBytes = ownerIdToOwnerIdBytes(owner.id);
          const rows = await evolu.loadQuery(
            rawQuery(
              kyselySql<{ readonly table: string }>`(select distinct "table"
                from "evolu_history"
                where "ownerId" = ${ownerBytes})`,
              "ownerTables",
              { prepare: true },
            ),
            { cache: false },
          );
          affectedTables = rows.flatMap((row) =>
            typeof row.table === "string" && isTable(row.table)
              ? [row.table]
              : [],
          );
        }
        const result = await evolu.deleteOwner(owner);
        if (!result.ok) throw new Error(formatDeleteOwnerError(result.error));
        if (hasLiveHistory) {
          ownerUsageCache.delete(owner.id);
          dropOwnerFromTableCache(owner.id, affectedTables);
          for (const table of affectedTables) {
            copiesCache.delete(table);
            invalidateWhereCacheForTable(table);
            invalidateHighestCacheForTable(table);
          }
          for (const [key, entry] of highestCache) {
            if (entry.owners.has(owner.id)) highestCache.delete(key);
          }
          const headRows = await evolu.loadQuery(historyHeadQuery, {
            cache: false,
          });
          const head = parseHeadRow(headRows[0]);
          if (
            head.rev < appliedRev ||
            (head.rev === appliedRev && !sameBytes(head.ts, appliedTs))
          ) {
            appliedRev = head.rev;
            appliedTs = head.ts;
            latestRev = head.rev;
            latestTs = head.ts;
            hasLatestHead = true;
            headInitialized = true;
          } else if (head.rev > appliedRev) {
            latestRev = head.rev;
            latestTs = head.ts;
            hasLatestHead = true;
            await runHistorySync();
          }
          notifyTableListeners(affectedTables);
          await refreshWhereListeners(affectedTables);
        }
      },
      catch: (error) =>
        new ShardDbError({
          table: "owner",
          message: error instanceof Error ? error.message : String(error),
        }),
    });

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
    void Promise.all([knownHead, head]).then(async ([before, after]) => {
      knownHead = head;
      if (after === null || after !== before) {
        advanceGeneration(completed);
        if (hasLiveHistory) await runHistorySync(true);
      }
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

  return {
    refresh: Effect.promise(() => runHistorySync(true)),
    readTable,
    readCopies,
    readCopiesWhere,
    readOldest,
    readHighest,
    mutate,
    subscribe: (table, listener) => {
      if (!isTable(table)) return () => {};
      if (!hasLiveHistory) {
        return evolu.subscribeQuery(tableQuery(table))(listener);
      }
      ensureHistorySubscribed();
      void ensureHeadInitialized();
      let set = tableListeners.get(table);
      if (set === undefined) {
        set = new Set<() => void>();
        tableListeners.set(table, set);
      }
      set.add(listener);
      return () => {
        set.delete(listener);
      };
    },
    subscribeWhere: (table, column, values, listener, options) => {
      if (!isColumnOf(table, column) || values.length === 0) return () => {};
      const { key, query } = copiesWhereQuery(table, column, values, options);
      if (!hasLiveHistory) {
        return evolu.subscribeQuery(query)(listener);
      }
      ensureHistorySubscribed();
      void ensureHeadInitialized();
      const cached = copiesWhereCache.get(key);
      const sub: WhereSubscription = {
        table,
        cacheKey: key,
        query,
        listener,
        lastRows: cached?.rows ?? null,
        active: true,
      };
      let set = whereListeners.get(table);
      if (set === undefined) {
        set = new Set<WhereSubscription>();
        whereListeners.set(table, set);
      }
      set.add(sub);
      // Prime snapshot once without firing so an unrelated write to the table
      // (such as marking an already-spent proof) can be filtered out.
      if (sub.lastRows === null) {
        void evolu
          .loadQuery(query, { cache: false })
          .then((raw) => {
            if (!sub.active || sub.lastRows !== null) return;
            const rows = mapStoredRows(raw);
            sub.lastRows = rows;
            if (!copiesWhereCache.has(key))
              copiesWhereCache.set(key, { table, rows });
          })
          .catch(() => {});
      }
      return () => {
        sub.active = false;
        set.delete(sub);
      };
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
