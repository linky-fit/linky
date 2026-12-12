import * as Ev from "@evolu/common";
import { Duration, Effect } from "effect";
import * as C from "../core";
import { LinkySchema, type LinkyDbSchema } from "../model/schema";
import { LinkyEvoluSchema } from "./linkyEvoluSchema";

export type LinkyEvolu = Ev.AppOwnerEvolu<typeof LinkyEvoluSchema>;
type Tbl = keyof LinkyDbSchema & string;
type URow = Readonly<Record<string, unknown>>;
type UQuery = Ev.Query<typeof LinkyEvoluSchema, Ev.Row>;
type Head = { readonly rev: number; readonly ts: Uint8Array | null };
type RO<T> = ReadonlyArray<T>;
type FilteredRead = "copies" | "copiesWhere" | "oldest";

export interface EvoluRuntime {
  readonly name: string;
  readonly loadQuery: (
    q: UQuery,
    o?: Ev.LoadQueryOptions,
  ) => Promise<Ev.QueryRows<Ev.Row>>;
  readonly subscribeQuery: (q: UQuery) => (fn: () => void) => () => void;
  readonly getQueryRows?: (q: UQuery) => Ev.QueryRows<Ev.Row>;
  readonly upsert: (...args: never[]) => unknown;
  readonly update: (...args: never[]) => unknown;
  readonly getMutationSize: (...args: never[]) => unknown;
  readonly useOwner: (owner: Ev.Owner) => () => void;
  readonly deleteOwner: (
    owner: Ev.ShardOwner,
  ) => Promise<Ev.Result<void, Ev.DeleteOwnerError>>;
}
export interface FailedWrite {
  readonly tables: RO<string>;
  readonly ownerIds: RO<Ev.OwnerId>;
  readonly rows: number;
  readonly error: string;
}
export interface AppliedWrite {
  readonly tables: RO<string>;
  readonly rows: number;
  readonly durationMs: number;
}
export interface SlowRead {
  readonly table: string;
  readonly rows: number;
  readonly queryMs: number;
  readonly mapMs: number;
  readonly durationMs: number;
}
export type EvoluDbTrace =
  | {
      readonly _tag: "Read";
      readonly table: string;
      readonly kind: "table" | FilteredRead;
      readonly rows: number;
      readonly queryMs: number;
      readonly mapMs: number;
      readonly uncached: boolean;
    }
  | {
      readonly _tag: "SyncGeneration";
      readonly generation: number;
      readonly owners: RO<Ev.OwnerId>;
      readonly uncachedReloads: number;
    };
export interface EvoluShardDbOptions {
  readonly syncState: Ev.ReadonlyStore<Ev.SyncState | null>;
  readonly hasEvoluRelay: boolean;
  readonly onOwnerDeleted?: (fn: (ownerId: Ev.OwnerId) => void) => () => void;
  readonly onWriteFailed?: (w: FailedWrite) => void;
  readonly onWriteApplied?: (w: AppliedWrite) => void;
  readonly onReadSlow?: (r: SlowRead) => void;
  readonly onTrace?: (t: EvoluDbTrace) => void;
}

const schema: Ev.EvoluSchema = LinkyEvoluSchema;
const isTable = (t: string): t is Tbl => Object.hasOwn(LinkySchema, t);
const isCol = (t: Tbl, c: string) => Object.hasOwn(LinkySchema[t], c);
const createQuery = Ev.createQueryBuilder(LinkyEvoluSchema);
const sql = Ev.kyselySql;
const raw = <R extends Ev.Row>(
  sub: ReturnType<typeof Ev.kyselySql<R>>,
  alias: string,
) =>
  createQuery((db) => db.selectFrom(sub.as(alias)).selectAll(), {
    prepare: true,
  });
const getOr = <K, V>(m: Map<K, V>, k: K, mk: () => V) => {
  let v = m.get(k);
  if (v === undefined) m.set(k, (v = mk()));
  return v;
};
const isOwner = (v: unknown): v is Ev.OwnerId =>
  typeof v === "string" && Ev.OwnerId.fromUnknown(v).ok;

type StoredRow = C.Columns &
  Omit<C.SystemColumns, "createdAt" | "updatedAt"> & {
    readonly createdAt: string | null;
    readonly updatedAt: string | null;
  };
const isStored = (r: URow): r is StoredRow =>
  typeof r.id === "string" &&
  isOwner(r.ownerId) &&
  (r.createdAt === null || typeof r.createdAt === "string") &&
  (r.updatedAt === null || typeof r.updatedAt === "string");
const mapRows = (res: RO<URow>): RO<C.Row<C.Columns>> =>
  res.flatMap((r) => {
    if (!isStored(r)) return [];
    const createdAt = r.createdAt ?? r.updatedAt;
    const updatedAt = r.updatedAt ?? r.createdAt;
    return createdAt && updatedAt ? [{ ...r, createdAt, updatedAt }] : [];
  });
const sameBytes = (a: Uint8Array | null, b: Uint8Array | null) =>
  a === b ||
  (!!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]));
const sameRows = (a: RO<C.Row<C.Columns>>, b: RO<C.Row<C.Columns>>) =>
  a === b ||
  (a.length === b.length &&
    a.every((r, i) => {
      const o = b[i]!;
      const ks = Object.keys(r);
      return (
        ks.length === Object.keys(o).length &&
        ks.every((k) => Object.is(r[k], o[k]))
      );
    }));
const parseHead = (r: URow | undefined): Head => ({
  rev: Number(r?.rev ?? 0),
  ts: r?.ts instanceof Uint8Array ? r.ts : null,
});

const rejection = ({ kind, table, row }: C.Mutation): string | null => {
  const cols = schema[table];
  if (!cols || !isTable(table)) return "unknown table";
  const vals: URow = row;
  for (const [c, type] of Object.entries(cols)) {
    const v = vals[c];
    if (v === undefined && kind === "update") continue;
    const res = type["~standard"].validate(v === undefined ? null : v);
    if (res instanceof Promise || res.issues !== undefined)
      return `invalid ${c}`;
  }
  for (const c in row)
    if (c !== "isDeleted" && !(c in cols)) return `unknown column ${c}`;
  return null;
};
const toEvoluRow = (row: C.Mutation["row"]): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const k in row)
    if (k !== "isDeleted" && row[k] !== undefined) out[k] = row[k];
  if (row.isDeleted !== undefined)
    out.isDeleted = row.isDeleted ? Ev.sqliteTrue : Ev.sqliteFalse;
  return out;
};

interface WhereSub {
  readonly query: UQuery;
  readonly fn: () => void;
  last: RO<C.Row<C.Columns>> | null;
  active: boolean;
}

export const createEvoluShardDb = (
  evolu: EvoluRuntime,
  opts: EvoluShardDbOptions,
): C.ShardDb<LinkyDbSchema> => {
  const { syncState, hasEvoluRelay, onOwnerDeleted, onTrace } = opts;
  const live = typeof evolu.getQueryRows === "function";
  const tQueries = new Map<string, UQuery>();
  const tQuery = (t: Tbl) =>
    getOr(tQueries, t, () => createQuery((db) => db.selectFrom(t).selectAll()));
  const headQuery = raw(
    Ev.kyselySql<{
      readonly rev: number;
      readonly ts: Uint8Array;
    }>`(select rowid as "rev", "timestamp" as "ts" from "evolu_history" order by rowid desc limit 1)`,
    "historyHead",
  );
  const readHead = () =>
    evolu.loadQuery(headQuery, { cache: false }).then((r) => parseHead(r[0]));
  const historyTables = async (whereSql: ReturnType<typeof Ev.kyselySql>) => {
    const q = raw(
      Ev.kyselySql<{
        readonly table: string;
      }>`(select distinct "table" from "evolu_history" where ${whereSql})`,
      "ht",
    );
    return (await evolu.loadQuery(q, { cache: false })).flatMap((r) =>
      typeof r.table === "string" && isTable(r.table) ? [r.table] : [],
    );
  };

  let syncGen = 0;
  let uncachedReloads = 0;
  const freshGen = new Set<UQuery>();
  const tableCache = new Map<Tbl, RO<C.Row<C.Columns>>>();
  const tSubs = new Map<Tbl, Set<() => void>>();
  const wSubs = new Map<Tbl, Set<WhereSub>>();
  let subbed = false;
  let headReady = false;
  let applied: Head = { rev: 0, ts: null };
  let syncQ = Promise.resolve();

  const call = (fn: () => void) => {
    try {
      fn();
    } catch {
      console.error("[linksync] subscriber failed");
    }
  };
  const emitRead = (
    table: string,
    rows: number,
    queryMs = 0,
    mapMs = 0,
    uncached = false,
    kind: "table" | FilteredRead = "table",
  ) =>
    onTrace?.({
      _tag: "Read",
      table,
      kind,
      rows,
      queryMs,
      mapMs,
      uncached,
    });
  const loadRaw = (q: UQuery): Promise<RO<URow>> => {
    if (live) return evolu.loadQuery(q, { cache: false });
    if (syncGen === 0 || freshGen.has(q)) return evolu.loadQuery(q);
    const gen = syncGen;
    uncachedReloads += 1;
    return evolu.loadQuery(q, { cache: false }).then((rows) => {
      if (syncGen === gen) freshGen.add(q);
      return rows;
    });
  };
  const loadRows = async (
    t: Tbl,
    q: UQuery,
    kind: "table" | FilteredRead,
  ): Promise<RO<C.Row<C.Columns>>> => {
    const uncached = live || (syncGen !== 0 && !freshGen.has(q));
    const t0 = performance.now();
    const rawRows = await loadRaw(q);
    const t1 = performance.now();
    const rows = mapRows(rawRows);
    const queryMs = Math.round(t1 - t0);
    const mapMs = Math.round(performance.now() - t1);
    emitRead(t, rows.length, queryMs, mapMs, uncached, kind);
    if (opts.onReadSlow && queryMs + mapMs >= 100)
      opts.onReadSlow({
        table: t,
        rows: rows.length,
        queryMs,
        mapMs,
        durationMs: queryMs + mapMs,
      });
    return rows;
  };
  const loadTable = async (t: Tbl) => {
    const cached = tableCache.get(t);
    if (cached) {
      emitRead(t, cached.length);
      return cached;
    }
    const head = applied;
    const rows = await loadRows(t, tQuery(t), "table");
    if (live && head === applied) tableCache.set(t, rows);
    return rows;
  };
  const copiesQuery = (
    t: Tbl,
    col: string,
    vals: RO<string>,
    opts?: C.CopiesWhereOptions,
  ) => {
    const liveOnly = opts?.matchTombstones
      ? sql``
      : sql` and "isDeleted" is not 1`;
    // A spent mark or tombstone can live in another shard than the matching copy.
    return raw(
      sql<Ev.Row>`(select * from ${sql.table(t)} where "id" in
      (select "id" from ${sql.table(t)} where ${sql.ref(col)} in (${sql.join(vals)})${liveOnly}))`,
      "copies",
    );
  };

  const notify = async (tables: Iterable<Tbl>) => {
    const list = [...tables];
    for (const t of list) for (const fn of [...(tSubs.get(t) ?? [])]) call(fn);
    await Promise.all(
      list.map(async (t) => {
        const subs = [...(wSubs.get(t) ?? [])].filter((s) => s.active);
        if (!subs.length) return;
        for (const s of subs) {
          const next = await loadRows(t, s.query, "copiesWhere");
          if (!s.active) continue;
          const prev = s.last;
          s.last = next;
          if (!prev || !sameRows(prev, next)) call(s.fn);
        }
      }),
    );
  };

  const syncHistory = async () => {
    const next = await readHead();
    if (!headReady) {
      applied = next;
      headReady = true;
      return;
    }
    if (next.rev === applied.rev && sameBytes(next.ts, applied.ts)) return;
    const changed =
      next.rev > applied.rev
        ? await historyTables(
            Ev.kyselySql`rowid > ${applied.rev} and rowid <= ${next.rev}`,
          )
        : null;
    applied = next;
    if (changed) {
      changed.forEach((t) => tableCache.delete(t));
      await notify(changed);
    } else {
      tableCache.clear();
      await notify(new Set([...tSubs.keys(), ...wSubs.keys()]));
    }
  };
  const sync = () =>
    live ? (syncQ = syncQ.then(syncHistory, syncHistory)) : Promise.resolve();

  const subHead = () => {
    if (!live || subbed) return;
    subbed = true;
    void sync();
    evolu.subscribeQuery(headQuery)(() => void sync());
  };
  const synced = <A>(fn: () => Promise<A>) =>
    Effect.promise(async () => {
      if (live) {
        subHead();
        await sync();
      }
      return fn();
    });

  onOwnerDeleted?.((ownerId) => {
    if (!live) return;
    const aff = new Set<Tbl>(
      [...tSubs.keys(), ...wSubs.keys()].filter((t) => !tableCache.has(t)),
    );
    for (const [t, rows] of tableCache)
      if (rows.some((r) => r.ownerId === ownerId)) {
        tableCache.set(
          t,
          rows.filter((r) => r.ownerId !== ownerId),
        );
        aff.add(t);
      }
    void notify(aff);
    void sync();
  });

  function readTable<T extends Tbl>(
    t: T,
  ): Effect.Effect<RO<C.Row<LinkyDbSchema[T]>>>;
  function readTable(t: string): Effect.Effect<RO<C.Row<C.Columns>>> {
    return isTable(t) ? synced(() => loadTable(t)) : Effect.succeed([]);
  }

  function filtered<T extends Tbl>(
    t: T,
    kind: FilteredRead,
    queries: UQuery[],
  ): Effect.Effect<RO<C.Row<LinkyDbSchema[T]>>>;
  function filtered(
    t: Tbl,
    kind: FilteredRead,
    queries: UQuery[],
  ): Effect.Effect<RO<C.Row<C.Columns>>> {
    return synced(async () =>
      (await Promise.all(queries.map((q) => loadRows(t, q, kind)))).flat(),
    );
  }

  const readable = new Set<Ev.OwnerId>();
  const usedCounts = new Map<Ev.OwnerId, number>();
  const syncFns = new Set<() => void>();
  const headStr = () =>
    readHead()
      .then((h) => (h.rev === 0 && !h.ts ? "" : `${h.rev}/${String(h.ts)}`))
      .catch(() => null);
  let knownHead: Promise<string | null> = hasEvoluRelay
    ? headStr()
    : Promise.resolve(null);
  let absorbing = false;
  const absorb = () => {
    if (absorbing) return;
    const tenant = syncState.get()?.tenants.find((t) => t.name === evolu.name);
    const done =
      tenant?.type !== "Active"
        ? []
        : tenant.owners.flatMap((o) =>
            o.type === "Writable" &&
            o.routes.some((r) => r.completeAt !== null) &&
            !readable.has(o.ownerId) &&
            (usedCounts.size === 0 || usedCounts.has(o.ownerId))
              ? [o.ownerId]
              : [],
          );
    if (!done.length) return;
    absorbing = true;
    const head = headStr();
    void Promise.all([knownHead, head]).then(async ([before, after]) => {
      knownHead = head;
      if (after === null || after !== before) {
        syncGen += 1;
        onTrace?.({
          _tag: "SyncGeneration",
          generation: syncGen,
          owners: done,
          uncachedReloads,
        });
        uncachedReloads = 0;
        freshGen.clear();
        if (live) await sync();
      }
      done.forEach((id) => readable.add(id));
      absorbing = false;
      syncFns.forEach((fn) => fn());
      absorb();
    });
  };
  if (hasEvoluRelay) {
    syncState.subscribe(absorb);
    absorb();
  }

  return {
    readTable,
    readCopies: (t, ids) => {
      if (!isTable(t) || !ids.length) return Effect.succeed([]);
      const unique = [...new Set(ids)];
      const chunks = Array.from(
        { length: Math.ceil(unique.length / 500) },
        (_, i) => unique.slice(i * 500, (i + 1) * 500),
      );
      return filtered(
        t,
        "copies",
        chunks.map((chunk) =>
          raw(
            sql<Ev.Row>`(select * from ${sql.table(t)} where "id" in (${sql.join(chunk)}))`,
            "copies",
          ),
        ),
      );
    },
    readCopiesWhere: (t, col, vals, opts) =>
      isTable(t) && isCol(t, col) && vals.length
        ? filtered(t, "copiesWhere", [copiesQuery(t, col, vals, opts)])
        : Effect.succeed([]),
    readOldest: (t, col, vals, owners, by) => {
      if (
        !isTable(t) ||
        !isCol(t, col) ||
        !isCol(t, by) ||
        !vals.length ||
        !owners.length
      )
        return Effect.succeed([]);
      return filtered(
        t,
        "oldest",
        Array.from(new Set(vals), (v) =>
          raw(
            sql<Ev.Row>`(select * from ${sql.table(t)} where ${sql.ref(col)} = ${v}
          and "ownerId" in (${sql.join(owners)}) and "createdAt" is not null
          order by substr("createdAt", 1, 19), ${sql.ref(by)} limit 1)`,
            "oldest",
          ),
        ),
      );
    },
    readHighest: (table, col, ownerIds) => {
      if (!isTable(table) || !isCol(table, col) || !ownerIds.length)
        return Effect.succeed(new Map());
      const q = createQuery((db) =>
        db
          .selectFrom("evolu_history")
          .select((eb) => ["id", eb.fn.max("value").as("value")])
          .where("ownerId", "in", ownerIds.map(Ev.ownerIdToOwnerIdBytes))
          .where("table", "=", table)
          .where("column", "=", col)
          .groupBy("id"),
      );
      return synced(async () => {
        const hi = new Map<string, number>();
        for (const { id, value } of await loadRaw(q))
          if (Ev.IdBytes.is(id) && typeof value === "number")
            hi.set(Ev.idBytesToId(id), value);
        return hi;
      });
    },
    mutate: (mutations) =>
      Effect.suspend(() => {
        for (const m of mutations) {
          const msg =
            rejection(m) ??
            (Number(
              Reflect.apply(evolu.getMutationSize, evolu, [m.table, m.row]),
            ) > Ev.maxMutationSize
              ? "too large"
              : null);
          if (msg)
            return Effect.fail(
              new C.ShardDbError({ table: m.table, message: msg }),
            );
        }
        const tables = [...new Set(mutations.map((m) => m.table))];
        const ownerIds = [...new Set(mutations.map((m) => m.owner.id))];
        subHead();
        const stored = Promise.all(
          mutations.map(
            (m) =>
              new Promise<void>((onSuccess, onError) =>
                Reflect.apply(evolu[m.kind], evolu, [
                  m.table,
                  toEvoluRow(m.row),
                  { owner: m.owner, onSuccess, onError },
                ]),
              ),
          ),
        );
        return Effect.tryPromise({
          try: () => stored,
          catch: (e) =>
            new C.ShardDbError({ table: tables.join(","), message: String(e) }),
        }).pipe(
          Effect.timed,
          Effect.flatMap(([took]) =>
            Effect.promise(async () => {
              if (live) {
                tables.forEach((t) => isTable(t) && tableCache.delete(t));
                await sync();
              }
              opts.onWriteApplied?.({
                tables,
                rows: mutations.length,
                durationMs: Math.round(Duration.toMillis(took)),
              });
            }),
          ),
          Effect.tapError((e) =>
            Effect.sync(() =>
              opts.onWriteFailed?.({
                tables,
                ownerIds,
                rows: mutations.length,
                error: e.message,
              }),
            ),
          ),
        );
      }),
    ownerUsage: (ownerId): Effect.Effect<C.OwnerUsage> =>
      synced(async () => {
        const q = raw(
          Ev.kyselySql<{
            readonly mutations: number;
            readonly bytes: number | null;
          }>`(select count(distinct "timestamp") as "mutations", sum(length(cast("value" as blob))) as "bytes" from "evolu_history" where "ownerId" = ${Ev.ownerIdToOwnerIdBytes(ownerId)})`,
          "ownerUsage",
        );
        const [first] = await evolu.loadQuery(
          q,
          live ? { cache: false } : undefined,
        );
        return {
          mutations: Number(first?.mutations ?? 0),
          bytes: Number(first?.bytes ?? 0),
        };
      }),
    deleteOwner: (owner) =>
      Effect.tryPromise({
        try: async () => {
          const affected = live
            ? (await sync(),
              await historyTables(
                Ev.kyselySql`"ownerId" = ${Ev.ownerIdToOwnerIdBytes(owner.id)}`,
              ))
            : [];
          const res = await evolu.deleteOwner(owner);
          if (!res.ok)
            throw new Error(
              res.error.type === "UnknownError"
                ? String(res.error.error)
                : res.error.type,
            );
          if (live) {
            affected.forEach((t) => tableCache.delete(t));
            applied = await readHead();
            headReady = true;
            await notify(affected);
          }
        },
        catch: (e) =>
          new C.ShardDbError({
            table: "owner",
            message: e instanceof Error ? e.message : String(e),
          }),
      }),
    subscribe: (table, fn) => {
      if (!isTable(table)) return () => {};
      if (!live) return evolu.subscribeQuery(tQuery(table))(fn);
      subHead();
      const set = getOr(tSubs, table, () => new Set());
      set.add(fn);
      return () => void set.delete(fn);
    },
    subscribeWhere: (table, col, vals, fn, opts) => {
      if (!isTable(table) || !isCol(table, col) || !vals.length)
        return () => {};
      const query = copiesQuery(table, col, vals, opts);
      if (!live) return evolu.subscribeQuery(query)(fn);
      subHead();
      const sub: WhereSub = { query, fn, last: null, active: true };
      const set = getOr(wSubs, table, () => new Set());
      set.add(sub);
      void loadRows(table, query, "copiesWhere")
        .then((rows) => {
          if (sub.active && !sub.last) sub.last = rows;
        })
        .catch(() => {});
      return () => {
        sub.active = false;
        set.delete(sub);
      };
    },
    useOwner: (owner) => {
      if (!hasEvoluRelay) return () => {};
      usedCounts.set(owner.id, (usedCounts.get(owner.id) ?? 0) + 1);
      const stop = evolu.useOwner(owner);
      absorb();
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        stop();
        const n = (usedCounts.get(owner.id) ?? 1) - 1;
        if (n <= 0) {
          usedCounts.delete(owner.id);
          readable.delete(owner.id);
        } else usedCounts.set(owner.id, n);
      };
    },
    ...(onOwnerDeleted ? { onOwnerDeleted } : {}),
    isOwnerSynced: (id) => !hasEvoluRelay || readable.has(id),
    subscribeOwnerSync: (fn) => {
      if (!hasEvoluRelay) return () => {};
      syncFns.add(fn);
      return () => void syncFns.delete(fn);
    },
  };
};
