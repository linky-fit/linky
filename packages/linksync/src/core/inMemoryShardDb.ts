import type { Owner, OwnerId, ShardOwner, SqliteBoolean } from "@evolu/common";
import { Clock, Effect } from "effect";
import type {
  Columns,
  CopiesWhereOptions,
  DbSchema,
  Mutation,
  OwnerUsage,
  Row,
  ShardDb,
} from "./ShardDb";
import { copiesMatching, oldestPerValue, valueBytes } from "./ShardDb";

export interface InMemoryShardDb<S extends DbSchema> extends ShardDb<S> {
  /** Owners currently opted into sync, for asserting the subscribe set. */
  readonly usedOwners: () => ReadonlyArray<OwnerId>;
  /** With `holdSync`, marks the owner's sync round finished. */
  readonly finishSync: (ownerId: OwnerId) => void;
}

const rowKey = (ownerId: OwnerId, id: string): string => `${ownerId}/${id}`;

const toSqliteBoolean = (value: boolean): SqliteBoolean => (value ? 1 : 0);

export type TableColumns<S extends DbSchema> = {
  readonly [T in keyof S]: ReadonlyArray<keyof S[T] & string>;
};

/**
 * Non-durable, single-process; for tests and quick experiments. Rows are kept
 * per table keyed by `(ownerId, id)`, so it has the same phantom-row
 * behavior as Evolu: an update aimed at the wrong owner creates a new row.
 * `tableColumns` lists each table's columns so a column never written reads
 * back as `null`, the way Evolu returns it. There is no relay, so every owner
 * counts as synced unless `holdSync` keeps them unsynced until `finishSync`.
 * `subscribeWhere` fires on every change to the table, not only to its rows.
 */
export const makeInMemoryShardDb = <S extends DbSchema>(
  tableColumns: TableColumns<S>,
  options: { readonly holdSync?: boolean } = {},
): InMemoryShardDb<S> => {
  const tables = new Map<string, Map<string, Row<Columns>>>();
  const tableSnapshots = new Map<string, ReadonlyArray<Row<Columns>>>();
  const usage = new Map<OwnerId, { mutations: number; bytes: number }>();
  let history: Array<{
    readonly ownerId: OwnerId;
    readonly table: string;
    readonly id: string;
    readonly column: string;
    readonly value: unknown;
  }> = [];
  const listeners = new Map<string, Set<() => void>>();
  const used = new Map<OwnerId, number>();
  const synced = new Set<OwnerId>();
  const syncListeners = new Set<() => void>();
  const ownerDeletedListeners = new Set<(ownerId: OwnerId) => void>();

  const tableRows = (table: string): Map<string, Row<Columns>> => {
    const existing = tables.get(table);
    if (existing !== undefined) return existing;
    const created = new Map<string, Row<Columns>>();
    tables.set(table, created);
    return created;
  };

  const recordUsage = (ownerId: OwnerId, columns: Columns): void => {
    const current = usage.get(ownerId) ?? { mutations: 0, bytes: 0 };
    const bytes = Object.entries(columns)
      .filter(([column]) => column !== "id")
      .reduce((total, [, value]) => total + valueBytes(value), 0);
    usage.set(ownerId, {
      mutations: current.mutations + 1,
      bytes: current.bytes + bytes,
    });
  };

  const apply = (mutation: Mutation, nowIso: string): void => {
    const rows = tableRows(mutation.table);
    const key = rowKey(mutation.owner.id, mutation.row.id);
    const previous = rows.get(key);
    const { isDeleted, ...columns } = mutation.row;
    const system = {
      ownerId: mutation.owner.id,
      createdAt: previous?.createdAt ?? nowIso,
      updatedAt: nowIso,
      isDeleted:
        isDeleted === undefined
          ? (previous?.isDeleted ?? null)
          : toSqliteBoolean(isDeleted),
    };
    const unset = Object.fromEntries(
      (tableColumns[mutation.table] ?? [])
        .filter((column) => previous?.[column] === undefined)
        .map((column) => [column, null]),
    );
    rows.set(key, { ...unset, ...previous, ...columns, ...system });
    tableSnapshots.delete(mutation.table);
    recordUsage(mutation.owner.id, mutation.row);
    for (const [column, value] of Object.entries(columns))
      history.push({
        ownerId: mutation.owner.id,
        table: mutation.table,
        id: mutation.row.id,
        column,
        value,
      });
  };

  const notify = (table: string): void => {
    for (const listener of listeners.get(table) ?? []) listener();
  };

  const subscribe = (table: string, listener: () => void): (() => void) => {
    const set = listeners.get(table) ?? new Set();
    listeners.set(table, set);
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  };

  // The overload lets the untyped storage satisfy the typed port without a
  // cast; every row in a table's map was written for that table.
  function readTable<T extends keyof S & string>(
    table: T,
  ): Effect.Effect<ReadonlyArray<Row<S[T]>>>;
  function readTable(
    table: string,
  ): Effect.Effect<ReadonlyArray<Row<Columns>>> {
    return Effect.sync(() => {
      const cached = tableSnapshots.get(table);
      if (cached !== undefined) return cached;
      const snapshot = [...tableRows(table).values()];
      tableSnapshots.set(table, snapshot);
      return snapshot;
    });
  }

  function readCopies<T extends keyof S & string>(
    table: T,
    ids: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyArray<Row<S[T]>>>;
  function readCopies(
    table: string,
    ids: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyArray<Row<Columns>>> {
    const wanted = new Set(ids);
    return Effect.sync(() =>
      [...tableRows(table).values()].filter((row) => wanted.has(row.id)),
    );
  }

  function readCopiesWhere<T extends keyof S & string>(
    table: T,
    column: keyof S[T] & string,
    values: ReadonlyArray<string>,
    options?: CopiesWhereOptions,
  ): Effect.Effect<ReadonlyArray<Row<S[T]>>>;
  function readCopiesWhere(
    table: string,
    column: string,
    values: ReadonlyArray<string>,
    options?: CopiesWhereOptions,
  ): Effect.Effect<ReadonlyArray<Row<Columns>>> {
    return Effect.sync(() =>
      copiesMatching([...tableRows(table).values()], column, values, options),
    );
  }

  function readOldest<T extends keyof S & string>(
    table: T,
    column: keyof S[T] & string,
    values: ReadonlyArray<string>,
    ownerIds: ReadonlyArray<OwnerId>,
    thenBy: keyof S[T] & string,
  ): Effect.Effect<ReadonlyArray<Row<S[T]>>>;
  function readOldest(
    table: string,
    column: string,
    values: ReadonlyArray<string>,
    ownerIds: ReadonlyArray<OwnerId>,
    thenBy: string,
  ): Effect.Effect<ReadonlyArray<Row<Columns>>> {
    const owners = new Set(ownerIds);
    return Effect.sync(() =>
      oldestPerValue(
        [...tableRows(table).values()].filter((row) => owners.has(row.ownerId)),
        column,
        values,
        thenBy,
      ),
    );
  }

  const readHighest = (
    table: string,
    column: string,
    ownerIds: ReadonlyArray<OwnerId>,
  ): Effect.Effect<ReadonlyMap<string, number>> =>
    Effect.sync(() => {
      const owners = new Set(ownerIds);
      const highest = new Map<string, number>();
      for (const entry of history)
        if (
          entry.table === table &&
          entry.column === column &&
          owners.has(entry.ownerId) &&
          typeof entry.value === "number" &&
          entry.value > (highest.get(entry.id) ?? -Infinity)
        )
          highest.set(entry.id, entry.value);
      return highest;
    });

  return {
    readTable,
    readCopies,
    readCopiesWhere,
    readOldest,
    readHighest,
    mutate: (mutations) =>
      Effect.map(Clock.currentTimeMillis, (millis) => {
        const nowIso = new Date(millis).toISOString();
        for (const mutation of mutations) apply(mutation, nowIso);
        for (const table of new Set(mutations.map((m) => m.table)))
          notify(table);
      }),
    subscribe,
    subscribeWhere: (table, _column, _values, listener) =>
      subscribe(table, listener),
    useOwner: (owner: Owner) => {
      used.set(owner.id, (used.get(owner.id) ?? 0) + 1);
      return () => {
        const count = (used.get(owner.id) ?? 1) - 1;
        if (count <= 0) used.delete(owner.id);
        else used.set(owner.id, count);
      };
    },
    ownerUsage: (ownerId): Effect.Effect<OwnerUsage> =>
      Effect.sync(() => usage.get(ownerId) ?? { mutations: 0, bytes: 0 }),
    deleteOwner: (owner: ShardOwner) =>
      Effect.sync(() => {
        const ownerId = owner.id;
        for (const [table, rows] of tables) {
          for (const [key, row] of rows)
            if (row.ownerId === ownerId) rows.delete(key);
          tableSnapshots.delete(table);
          notify(table);
        }
        usage.delete(ownerId);
        history = history.filter((entry) => entry.ownerId !== ownerId);
        used.delete(ownerId);
        for (const listener of ownerDeletedListeners) listener(ownerId);
      }),
    onOwnerDeleted: (listener) => {
      ownerDeletedListeners.add(listener);
      return () => {
        ownerDeletedListeners.delete(listener);
      };
    },
    isOwnerSynced: (ownerId) => !options.holdSync || synced.has(ownerId),
    subscribeOwnerSync: (listener) => {
      syncListeners.add(listener);
      return () => {
        syncListeners.delete(listener);
      };
    },
    usedOwners: () => [...used.keys()],
    finishSync: (ownerId) => {
      synced.add(ownerId);
      for (const listener of syncListeners) listener();
    },
  };
};
