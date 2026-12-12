import type { Owner, OwnerId, ShardOwner } from "@evolu/common";
import { Clock, Effect } from "effect";
import {
  derivedReads,
  valueBytes,
  type Columns,
  type DbSchema,
  type Mutation,
  type Row,
  type ShardDb,
} from "./ShardDb";

export interface InMemoryShardDb<S extends DbSchema> extends ShardDb<S> {
  readonly usedOwners: () => ReadonlyArray<OwnerId>;
  readonly finishSync: (ownerId: OwnerId) => void;
}
export type TableColumns<S extends DbSchema> = {
  readonly [T in keyof S]: ReadonlyArray<keyof S[T] & string>;
};
const listen = <T>(set: Set<T>, fn: T) => (
  set.add(fn),
  () => void set.delete(fn)
);

export const makeInMemoryShardDb = <S extends DbSchema>(
  tableColumns: TableColumns<S>,
  options: { readonly holdSync?: boolean } = {},
): InMemoryShardDb<S> => {
  const tables = new Map<string, Map<string, Row<Columns>>>();
  const snapshots = new Map<string, ReadonlyArray<Row<Columns>>>();
  const usage = new Map<OwnerId, { mutations: number; bytes: number }>();
  let history: Array<{
    ownerId: OwnerId;
    table: string;
    id: string;
    column: string;
    value: unknown;
  }> = [];
  const listeners = new Map<string, Set<() => void>>();
  const used = new Map<OwnerId, number>();
  const synced = new Set<OwnerId>();
  const syncFns = new Set<() => void>();
  const delFns = new Set<(id: OwnerId) => void>();

  const rowsOf = (t: string) => {
    let m = tables.get(t);
    if (!m) tables.set(t, (m = new Map()));
    return m;
  };
  const notify = (t: string) => listeners.get(t)?.forEach((fn) => fn());
  const subscribe = (t: string, fn: () => void) => {
    let s = listeners.get(t);
    if (!s) listeners.set(t, (s = new Set()));
    return listen(s, fn);
  };
  const apply = (m: Mutation, nowIso: string) => {
    const rows = rowsOf(m.table);
    const key = `${m.owner.id}/${m.row.id}`;
    const prev = rows.get(key);
    const { isDeleted, ...cols } = m.row;
    const unset = Object.fromEntries(
      (tableColumns[m.table] ?? [])
        .filter((c) => prev?.[c] === undefined)
        .map((c) => [c, null]),
    );
    rows.set(key, {
      ...unset,
      ...prev,
      ...cols,
      ownerId: m.owner.id,
      createdAt: prev?.createdAt ?? nowIso,
      updatedAt: nowIso,
      isDeleted:
        isDeleted === undefined ? (prev?.isDeleted ?? null) : isDeleted ? 1 : 0,
    });
    snapshots.delete(m.table);
    const cur = usage.get(m.owner.id) ?? { mutations: 0, bytes: 0 };
    const bytes = Object.entries(m.row)
      .filter(([c]) => c !== "id")
      .reduce((n, [, v]) => n + valueBytes(v), 0);
    usage.set(m.owner.id, {
      mutations: cur.mutations + 1,
      bytes: cur.bytes + bytes,
    });
    for (const [column, value] of Object.entries(cols))
      history.push({
        ownerId: m.owner.id,
        table: m.table,
        id: m.row.id,
        column,
        value,
      });
  };

  function readTable<T extends keyof S & string>(
    t: T,
  ): Effect.Effect<ReadonlyArray<Row<S[T]>>>;
  function readTable(t: string): Effect.Effect<ReadonlyArray<Row<Columns>>> {
    return Effect.sync(() => {
      let snap = snapshots.get(t);
      if (!snap) snapshots.set(t, (snap = [...rowsOf(t).values()]));
      return snap;
    });
  }

  return {
    readTable,
    ...derivedReads(readTable),
    readHighest: (table, col, ownerIds) =>
      Effect.sync(() => {
        const owners = new Set(ownerIds);
        const hi = new Map<string, number>();
        for (const e of history)
          if (
            e.table === table &&
            e.column === col &&
            owners.has(e.ownerId) &&
            typeof e.value === "number" &&
            e.value > (hi.get(e.id) ?? -Infinity)
          )
            hi.set(e.id, e.value);
        return hi;
      }),
    mutate: (ms) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const iso = new Date(now).toISOString();
        ms.forEach((m) => apply(m, iso));
        new Set(ms.map((m) => m.table)).forEach(notify);
      }),
    subscribe,
    subscribeWhere: (t, _c, _v, fn) => subscribe(t, fn),
    useOwner: (owner: Owner) => {
      used.set(owner.id, (used.get(owner.id) ?? 0) + 1);
      return () => {
        const n = (used.get(owner.id) ?? 1) - 1;
        if (n <= 0) used.delete(owner.id);
        else used.set(owner.id, n);
      };
    },
    ownerUsage: (id) =>
      Effect.sync(() => usage.get(id) ?? { mutations: 0, bytes: 0 }),
    deleteOwner: (owner: ShardOwner) =>
      Effect.sync(() => {
        for (const [t, rows] of tables) {
          for (const [k, r] of rows) if (r.ownerId === owner.id) rows.delete(k);
          snapshots.delete(t);
          notify(t);
        }
        usage.delete(owner.id);
        history = history.filter((e) => e.ownerId !== owner.id);
        used.delete(owner.id);
        delFns.forEach((fn) => fn(owner.id));
      }),
    onOwnerDeleted: (fn) => listen(delFns, fn),
    isOwnerSynced: (id) => !options.holdSync || synced.has(id),
    subscribeOwnerSync: (fn) => listen(syncFns, fn),
    usedOwners: () => [...used.keys()],
    finishSync: (id) => {
      synced.add(id);
      syncFns.forEach((fn) => fn());
    },
  };
};
