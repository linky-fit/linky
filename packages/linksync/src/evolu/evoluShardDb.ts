import * as Ev from "@evolu/common";
import type { IndexesConfig } from "@evolu/common/local-first";
import * as D from "@linky-fit/domain";
import { Effect as E } from "effect";
import * as C from "../core";
import { getOr, listen, noop } from "../core/db";
import {
  LinkySchema,
  messageContentColumns,
  type LinkyDbSchema,
} from "../model";

const CashuTokenId = Ev.id("CashuToken");
export type CashuTokenId = typeof CashuTokenId.Output;
const { deletedAtSec: _d, ...legacyMsgCols } = messageContentColumns;
const { id: _ri, conversationId: _rc, ...legacyRxCols } = LinkySchema.reaction;
void _d;
void _ri;
void _rc;
const {
  NonEmptyString: s,
  NonEmptyString100: s100,
  NonEmptyString1000: s1k,
} = D;
const { nullOr: n, PositiveInt: pos } = Ev;

/** `LinkySchema` plus legacy lane tables/columns read only by migrations. */
export const LinkyEvoluSchema = {
  ...LinkySchema,
  contact: {
    ...LinkySchema.contact,
    chatLastSeenAtSec: n(pos),
    chatPeerSeenSinceSec: n(pos),
    chatPeerSeenAtSec: n(pos),
  },
  nostrMessage: {
    id: Ev.id("NostrMessage"),
    contactId: D.ContactId,
    ...legacyMsgCols,
  },
  nostrReaction: { id: Ev.id("NostrReaction"), ...legacyRxCols },
  cashuToken: {
    id: CashuTokenId,
    token: s,
    originalTokenText: n(s),
    rawToken: n(s),
    mint: n(s1k),
    unit: n(s100),
    amount: n(pos),
    state: n(s100),
    error: n(s1k),
  },
  transaction: {
    ...LinkySchema.transaction,
    category: n(s100),
    phase: n(s100),
  },
  ownerMeta: { id: Ev.id("OwnerMeta"), scope: s100, value: s1k },
};
export const linkyIndexes: IndexesConfig = (c) => [
  c("cashuProofState").on("cashuProof").column("state"),
  c("cashuProofOperationId").on("cashuProof").column("operationId"),
  c("cashuProofKeysetCreatedSecond")
    .on("cashuProof")
    .column("keysetId")
    .expression(Ev.kyselySql`substr("createdAt", 1, 19)`)
    .column("mint"),
  c("historyTable").on("evolu_history").column("table"),
];

export type LinkyEvolu = Ev.AppOwnerEvolu<typeof LinkyEvoluSchema>;
type Tbl = keyof LinkyDbSchema & string;
type URow = Readonly<Record<string, unknown>>;
type UQuery = Ev.Query<typeof LinkyEvoluSchema, Ev.Row>;
type Head = { readonly rev: number; readonly ts: Uint8Array | null };
type RO<T> = ReadonlyArray<T>;
type ReadKind = "table" | "copies" | "copiesWhere" | "oldest";
type DelRes = Promise<Ev.Result<void, Ev.DeleteOwnerError>>;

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
  readonly deleteOwner: (owner: Ev.ShardOwner) => DelRes;
}
export type FailedWrite = {
  readonly tables: RO<string>;
  readonly ownerIds: RO<Ev.OwnerId>;
  readonly rows: number;
  readonly error: string;
};
export type AppliedWrite = {
  readonly tables: RO<string>;
  readonly rows: number;
  readonly durationMs: number;
};
export type SlowRead = {
  readonly table: string;
  readonly rows: number;
  readonly queryMs: number;
  readonly mapMs: number;
  readonly durationMs: number;
};
export type EvoluDbTrace =
  | {
      readonly _tag: "Read";
      readonly table: string;
      readonly kind: ReadKind;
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

export const writableOwners = (state: Ev.SyncState | null, name: string) => {
  const t = state?.tenants.find((x) => x.name === name);
  return t?.type === "Active"
    ? t.owners.filter((o) => o.type === "Writable")
    : [];
};

const isTable = (t: string): t is Tbl => Object.hasOwn(LinkySchema, t);
const isCol = (t: Tbl, c: string) => Object.hasOwn(LinkySchema[t], c);
const createQuery = Ev.createQueryBuilder(LinkyEvoluSchema);
const sql = Ev.kyselySql;
const qRaw = (sub: ReturnType<typeof sql<Ev.Row>>) =>
  createQuery((db) => db.selectFrom(sub.as("q")).selectAll(), {
    prepare: true,
  });
const dbErr = (table: string, e: unknown) =>
  new C.ShardDbError({
    table,
    message: e instanceof Error ? e.message : String(e),
  });

type StoredRow = C.Columns &
  Omit<C.SystemColumns, "createdAt" | "updatedAt"> & {
    readonly createdAt: string | null;
    readonly updatedAt: string | null;
  };
const isStored = (r: URow): r is StoredRow =>
  typeof r.id === "string" &&
  typeof r.ownerId === "string" &&
  Ev.OwnerId.fromUnknown(r.ownerId).ok &&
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

const rejection = ({ kind, table, row }: C.Mutation): string | null => {
  if (!isTable(table)) return "unknown table";
  const cols: Readonly<Record<string, Ev.StandardSchemaV1>> =
    LinkySchema[table];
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
    out.isDeleted = Ev.booleanToSqliteBoolean(row.isDeleted);
  return out;
};

type WhereSub = {
  readonly query: UQuery;
  readonly fn: () => void;
  last: RO<C.Row<C.Columns>> | null;
  active: boolean;
};
const headQuery = qRaw(
  sql<Ev.Row>`(select rowid as "rev", "timestamp" as "ts" from "evolu_history" order by rowid desc limit 1)`,
);
const copiesQuery = (
  t: Tbl,
  col: string,
  vals: RO<string>,
  o?: C.CopiesWhereOptions,
) => {
  const liveOnly = o?.matchTombstones ? sql`` : sql` and "isDeleted" is not 1`;
  // A spent mark or tombstone can live in another shard than the matching copy.
  return qRaw(
    sql<Ev.Row>`(select * from ${sql.table(t)} where "id" in (select "id" from ${sql.table(t)} where ${sql.ref(col)} in (${sql.join(vals)})${liveOnly}))`,
  );
};

export const createEvoluShardDb = (
  evolu: EvoluRuntime,
  opts: EvoluShardDbOptions,
): C.ShardDb<LinkyDbSchema> => {
  const { syncState, hasEvoluRelay, onOwnerDeleted, onTrace } = opts;
  const live = typeof evolu.getQueryRows === "function";
  const noCache = { cache: false } as const;
  const tQueries = new Map<string, UQuery>();
  const tQuery = (t: Tbl) =>
    getOr(tQueries, t, () => createQuery((db) => db.selectFrom(t).selectAll()));
  const readHead = (): Promise<Head> =>
    evolu.loadQuery(headQuery, noCache).then(([r]) => ({
      rev: Number(r?.rev ?? 0),
      ts: r?.ts instanceof Uint8Array ? r.ts : null,
    }));
  const historyTables = async (w: ReturnType<typeof sql>) => {
    const q = qRaw(
      sql<Ev.Row>`(select distinct "table" from "evolu_history" where ${w})`,
    );
    const rs = await evolu.loadQuery(q, noCache);
    return rs.flatMap((r) =>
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
  const loadRaw = (q: UQuery): Promise<RO<URow>> => {
    if (live) return evolu.loadQuery(q, noCache);
    if (syncGen === 0 || freshGen.has(q)) return evolu.loadQuery(q);
    const gen = syncGen;
    uncachedReloads += 1;
    return evolu
      .loadQuery(q, noCache)
      .then((rs) => (syncGen === gen && freshGen.add(q), rs));
  };
  const loadRows = async (table: Tbl, q: UQuery, kind: ReadKind) => {
    const uncached = live || (syncGen !== 0 && !freshGen.has(q));
    const t0 = performance.now();
    const raw = await loadRaw(q);
    const t1 = performance.now();
    const rows = mapRows(raw);
    const queryMs = Math.round(t1 - t0);
    const mapMs = Math.round(performance.now() - t1);
    onTrace?.({
      _tag: "Read",
      table,
      kind,
      rows: rows.length,
      queryMs,
      mapMs,
      uncached,
    });
    const durationMs = queryMs + mapMs;
    if (opts.onReadSlow && durationMs >= 100)
      opts.onReadSlow({ table, rows: rows.length, queryMs, mapMs, durationMs });
    return rows;
  };
  const loadTable = async (table: Tbl) => {
    const cached = tableCache.get(table);
    if (cached) {
      const r = {
        _tag: "Read" as const,
        table,
        kind: "table" as const,
        rows: cached.length,
      };
      onTrace?.({ ...r, queryMs: 0, mapMs: 0, uncached: false });
      return cached;
    }
    const head = applied;
    const rows = await loadRows(table, tQuery(table), "table");
    if (live && head === applied) tableCache.set(table, rows);
    return rows;
  };
  const notify = async (tables: Iterable<Tbl>) => {
    const list = [...tables];
    for (const t of list) for (const fn of [...(tSubs.get(t) ?? [])]) call(fn);
    await Promise.all(
      list.map(async (t) => {
        for (const s of [...(wSubs.get(t) ?? [])]) {
          if (!s.active) continue;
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
    const range = sql`rowid > ${applied.rev} and rowid <= ${next.rev}`;
    const changed = next.rev > applied.rev ? await historyTables(range) : null;
    applied = next;
    if (changed) changed.forEach((t) => tableCache.delete(t));
    else tableCache.clear();
    await notify(changed ?? new Set([...tSubs.keys(), ...wSubs.keys()]));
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
    E.promise(async () => {
      if (live) {
        subHead();
        await sync();
      }
      return fn();
    });

  onOwnerDeleted?.((ownerId) => {
    if (!live) return;
    const allSub = [...tSubs.keys(), ...wSubs.keys()];
    const aff = new Set<Tbl>(allSub.filter((t) => !tableCache.has(t)));
    for (const [t, rows] of tableCache) {
      const kept = rows.filter((r) => r.ownerId !== ownerId);
      if (kept.length !== rows.length) {
        tableCache.set(t, kept);
        aff.add(t);
      }
    }
    void notify(aff);
    void sync();
  });

  function readTable<T extends Tbl>(
    t: T,
  ): E.Effect<RO<C.Row<LinkyDbSchema[T]>>>;
  function readTable(t: string): E.Effect<RO<C.Row<C.Columns>>> {
    return isTable(t) ? synced(() => loadTable(t)) : E.succeed([]);
  }
  function filtered<T extends Tbl>(
    t: T,
    kind: Exclude<ReadKind, "table">,
    qs: UQuery[],
  ): E.Effect<RO<C.Row<LinkyDbSchema[T]>>>;
  function filtered(t: Tbl, kind: Exclude<ReadKind, "table">, qs: UQuery[]) {
    return synced(async () =>
      (await Promise.all(qs.map((q) => loadRows(t, q, kind)))).flat(),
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
    const done = writableOwners(syncState.get(), evolu.name).flatMap((o) => {
      const ok =
        o.routes.some((r) => r.completeAt !== null) &&
        !readable.has(o.ownerId) &&
        (usedCounts.size === 0 || usedCounts.has(o.ownerId));
      return ok ? [o.ownerId] : [];
    });
    if (!done.length) return;
    absorbing = true;
    const head = headStr();
    void Promise.all([knownHead, head]).then(async ([before, after]) => {
      knownHead = head;
      if (after === null || after !== before) {
        syncGen += 1;
        const t = {
          _tag: "SyncGeneration" as const,
          generation: syncGen,
          owners: done,
        };
        onTrace?.({ ...t, uncachedReloads });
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

  const mutate: C.ShardDb<LinkyDbSchema>["mutate"] = (mutations) =>
    E.suspend(() => {
      for (const m of mutations) {
        const size = Number(
          Reflect.apply(evolu.getMutationSize, evolu, [m.table, m.row]),
        );
        const msg =
          rejection(m) ?? (size > Ev.maxMutationSize ? "too large" : null);
        if (msg)
          return E.fail(new C.ShardDbError({ table: m.table, message: msg }));
      }
      const tables = [...new Set(mutations.map((m) => m.table))];
      const ownerIds = [...new Set(mutations.map((m) => m.owner.id))];
      subHead();
      const applyOne = (m: C.Mutation) =>
        new Promise<void>((onSuccess, onError) => {
          const args = [
            m.table,
            toEvoluRow(m.row),
            { owner: m.owner, onSuccess, onError },
          ];
          Reflect.apply(evolu[m.kind], evolu, args);
        });
      return E.tryPromise({
        try: async () => {
          const t0 = performance.now();
          await Promise.all(mutations.map(applyOne));
          if (live) {
            tables.forEach((t) => isTable(t) && tableCache.delete(t));
            await sync();
          }
          const durationMs = Math.round(performance.now() - t0);
          opts.onWriteApplied?.({ tables, rows: mutations.length, durationMs });
        },
        catch: (e) => {
          const err = new C.ShardDbError({
            table: tables.join(","),
            message: String(e),
          });
          const info = {
            tables,
            ownerIds,
            rows: mutations.length,
            error: err.message,
          };
          opts.onWriteFailed?.(info);
          return err;
        },
      });
    });

  return {
    readTable,
    readCopies: (t, ids) => {
      if (!isTable(t) || !ids.length) return E.succeed([]);
      const u = [...new Set(ids)];
      const qs: UQuery[] = [];
      for (let i = 0; i < u.length; i += 500) {
        const c = u.slice(i, i + 500);
        qs.push(
          qRaw(
            sql<Ev.Row>`(select * from ${sql.table(t)} where "id" in (${sql.join(c)}))`,
          ),
        );
      }
      return filtered(t, "copies", qs);
    },
    readCopiesWhere: (t, col, vals, o) =>
      isTable(t) && isCol(t, col) && vals.length
        ? filtered(t, "copiesWhere", [copiesQuery(t, col, vals, o)])
        : E.succeed([]),
    readOldest: (t, col, vals, owners, by) => {
      if (
        !isTable(t) ||
        !isCol(t, col) ||
        !isCol(t, by) ||
        !vals.length ||
        !owners.length
      )
        return E.succeed([]);
      const qs = Array.from(new Set(vals), (v) =>
        qRaw(
          sql<Ev.Row>`(select * from ${sql.table(t)} where ${sql.ref(col)} = ${v} and "ownerId" in (${sql.join(owners)}) and "createdAt" is not null order by substr("createdAt", 1, 19), ${sql.ref(by)} limit 1)`,
        ),
      );
      return filtered(t, "oldest", qs);
    },
    readHighest: (table, col, ownerIds) => {
      if (!isTable(table) || !isCol(table, col) || !ownerIds.length)
        return E.succeed(new Map());
      const ids = ownerIds.map(Ev.ownerIdToOwnerIdBytes);
      const q = qRaw(
        sql<Ev.Row>`(select "id", max("value") as "value" from "evolu_history" where "ownerId" in (${sql.join(ids)}) and "table" = ${table} and "column" = ${col} group by "id")`,
      );
      return synced(async () => {
        const hi = new Map<string, number>();
        for (const { id, value } of await loadRaw(q))
          if (Ev.IdBytes.is(id) && typeof value === "number")
            hi.set(Ev.idBytesToId(id), value);
        return hi;
      });
    },
    mutate,
    ownerUsage: (ownerId): E.Effect<C.OwnerUsage> =>
      synced(async () => {
        const ob = Ev.ownerIdToOwnerIdBytes(ownerId);
        const q = qRaw(
          sql<Ev.Row>`(select count(distinct "timestamp") as "mutations", sum(length(cast("value" as blob))) as "bytes" from "evolu_history" where "ownerId" = ${ob})`,
        );
        const [r] = await evolu.loadQuery(q, live ? noCache : undefined);
        return {
          mutations: Number(r?.mutations ?? 0),
          bytes: Number(r?.bytes ?? 0),
        };
      }),
    deleteOwner: (owner) =>
      E.tryPromise({
        try: async () => {
          const ob = Ev.ownerIdToOwnerIdBytes(owner.id);
          const aff = live
            ? (await sync(), await historyTables(sql`"ownerId" = ${ob}`))
            : [];
          const res = await evolu.deleteOwner(owner);
          if (!res.ok) {
            const e = res.error;
            throw new Error(
              e.type === "UnknownError" ? String(e.error) : e.type,
            );
          }
          if (live) {
            aff.forEach((t) => tableCache.delete(t));
            applied = await readHead();
            headReady = true;
            await notify(aff);
          }
        },
        catch: (e) => dbErr("owner", e),
      }),
    subscribe: (table, fn) => {
      if (!isTable(table)) return noop;
      if (!live) return evolu.subscribeQuery(tQuery(table))(fn);
      subHead();
      return listen(
        getOr(tSubs, table, () => new Set()),
        fn,
      );
    },
    subscribeWhere: (table, col, vals, fn, o) => {
      if (!isTable(table) || !isCol(table, col) || !vals.length) return noop;
      const query = copiesQuery(table, col, vals, o);
      if (!live) return evolu.subscribeQuery(query)(fn);
      subHead();
      const sub: WhereSub = { query, fn, last: null, active: true };
      const set = getOr(wSubs, table, () => new Set());
      set.add(sub);
      void loadRows(table, query, "copiesWhere")
        .then((rs) => sub.active && !sub.last && (sub.last = rs))
        .catch(noop);
      return () => {
        sub.active = false;
        set.delete(sub);
      };
    },
    useOwner: (owner) => {
      if (!hasEvoluRelay) return noop;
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
    ...(onOwnerDeleted && { onOwnerDeleted }),
    isOwnerSynced: (id) => !hasEvoluRelay || readable.has(id),
    subscribeOwnerSync: (fn) => (hasEvoluRelay ? listen(syncFns, fn) : noop),
  };
};
