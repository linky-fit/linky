import type * as Ev from "@evolu/common";
import { createIdFromString } from "@evolu/common";
import { Clock, Effect as E, Schema, Semaphore } from "effect";
import * as DB from "./db";

type Eff<A, Err = never> = E.Effect<A, Err>;
type K<O> = keyof O & string;
type Tbl<
  R extends DB.ScopeRegistry,
  A extends keyof R,
> = R[A]["tables"][number];
type RO<T> = ReadonlyArray<T>;
type Res<C extends DB.Columns> = Eff<RO<DB.Row<C>>>;
type Err = DB.ShardDbError;
type Cb = () => void;
type WhereF<S extends CoreSchema, T extends K<S>> = {
  readonly table: T;
  readonly column: K<S[T]>;
  readonly values: RO<string>;
} & DB.CopiesWhereOptions;

export type ShardPointerColumns = {
  readonly id: string;
  readonly scope: string;
  readonly index: number;
  readonly rotatedAtMs: number | null;
};
export type CoreSchema = DB.DbSchema & {
  readonly shardPointer: ShardPointerColumns;
};
export const shardPointerId = (scope: string): string =>
  createIdFromString(`shardPointer/${scope}`);

export type Shard = { readonly index: number; readonly owner: Ev.Owner };
export type RotationOutcome =
  | { readonly rotated: true; readonly index: number }
  | {
      readonly rotated: false;
      readonly reason: "fixed" | "belowThreshold" | "cooldown";
    };
export type ShardRotation<Scope extends string = string> = {
  readonly scope: Scope;
  readonly index: number;
};
export type PointerRepair<Scope extends string = string> = {
  readonly scope: Scope;
  readonly from: number;
  readonly to: number;
};
export type ForgottenShard = { readonly scope: string; readonly index: number };
export class RowNotFound extends Schema.TaggedError<RowNotFound>()(
  "RowNotFound",
  { scope: Schema.String, table: Schema.String, id: Schema.String },
) {}
export class UnknownScope extends Schema.TaggedError<UnknownScope>()(
  "UnknownScope",
  { scope: Schema.String },
) {}
export type RowWrite<C extends DB.Columns> =
  | { readonly kind: "insert"; readonly row: DB.WriteRow<C> }
  | {
      readonly kind: "update";
      readonly id: C["id"];
      readonly patch: DB.Patch<C>;
    };

type ReadSc<S extends CoreSchema, R extends DB.ScopeRegistry<K<S>>> = <
  A extends K<R>,
  T extends Tbl<R, A>,
>(
  s: A,
  t: T,
) => Res<S[T]>;

export interface ShardStore<
  S extends CoreSchema,
  R extends DB.ScopeRegistry<K<S>>,
> {
  readonly appOwner: Ev.AppOwner;
  readonly activeIndex: (s: K<R>) => Eff<number>;
  readonly shardOwner: (s: K<R>, i: number) => Ev.Owner;
  readonly visibleShards: (s: K<R>) => Eff<RO<Shard>>;
  readonly rows: ReadSc<S, R>;
  readonly copies: ReadSc<S, R>;
  readonly copiesOf: <A extends K<R>, T extends Tbl<R, A>>(
    s: A,
    t: T,
    id: S[T]["id"],
  ) => Res<S[T]>;
  readonly copiesOfIds: <A extends K<R>, T extends Tbl<R, A>>(
    s: A,
    t: T,
    ids: RO<S[T]["id"]>,
  ) => Res<S[T]>;
  readonly copiesWhere: <A extends K<R>, T extends Tbl<R, A>>(
    s: A,
    t: T,
    c: K<S[T]>,
    v: RO<string>,
    o?: DB.CopiesWhereOptions,
  ) => Res<S[T]>;
  readonly oldestWhere: <A extends K<R>, T extends Tbl<R, A>>(
    s: A,
    t: T,
    c: K<S[T]>,
    v: RO<string>,
    by: K<S[T]>,
  ) => Res<S[T]>;
  readonly highest: <A extends K<R>, T extends Tbl<R, A>>(
    s: A,
    t: T,
    c: K<S[T]>,
  ) => Eff<ReadonlyMap<string, number>>;
  readonly insert: <A extends K<R>, T extends Tbl<R, A>>(
    s: A,
    t: T,
    r: DB.WriteRow<S[T]>,
    o?: { readonly revive?: boolean },
  ) => Eff<void, Err>;
  readonly insertRemoved: <A extends K<R>, T extends Tbl<R, A>>(
    s: A,
    t: T,
    r: { readonly id: S[T]["id"] } & DB.Patch<S[T]>,
  ) => Eff<void, Err>;
  readonly update: <A extends K<R>, T extends Tbl<R, A>>(
    s: A,
    t: T,
    id: S[T]["id"],
    p: DB.Patch<S[T]>,
  ) => Eff<void, Err | RowNotFound>;
  readonly write: <A extends K<R>, T extends Tbl<R, A>>(
    s: A,
    t: T,
    w: RO<RowWrite<S[T]>>,
  ) => Eff<void, Err>;
  readonly remove: <A extends K<R>, T extends Tbl<R, A>>(
    s: A,
    t: T,
    id: S[T]["id"],
  ) => Eff<void, Err | RowNotFound>;
  readonly ingest: <A extends K<R>, T extends Tbl<R, A>>(
    s: A,
    t: T,
    rows: RO<DB.Row<S[T]>>,
  ) => Eff<{ readonly ingested: number }, Err>;
  readonly foreignRows: <T extends K<S>>(t: T, o: Ev.OwnerId) => Res<S[T]>;
  readonly rotate: (s: K<R>) => Eff<number, Err | UnknownScope>;
  readonly maybeRotate: (s: K<R>) => Eff<RotationOutcome, Err | UnknownScope>;
  readonly syncOwners: () => Eff<RO<Ev.Owner>>;
  readonly hydrationOwners: () => Eff<RO<Ev.Owner>>;
  readonly subscribedOwners: () => RO<Ev.OwnerId>;
  readonly reconcileSync: () => Eff<void>;
  readonly hydrated: Eff<boolean>;
  readonly subscribeHydration: (fn: Cb) => Cb;
  readonly repairPointers: () => Eff<RO<PointerRepair<K<R>>>, Err>;
  readonly forget: (s?: K<R>) => Eff<RO<ForgottenShard>, Err>;
  readonly subscribe: (s: K<R>, fn: Cb) => Cb;
  readonly subscribeTable: <A extends K<R>, T extends Tbl<R, A>>(
    s: A,
    t: T,
    fn: Cb,
  ) => Cb;
  readonly subscribeWhere: <A extends K<R>, T extends Tbl<R, A>>(
    s: A,
    f: WhereF<S, T>,
    fn: Cb,
  ) => Cb;
  readonly subscribePointers: (fn: Cb) => Cb;
  readonly followPointers: (fn: (r: ShardRotation<K<R>>) => void) => Cb;
}

export type ShardRetention = {
  readonly get: (scope: string) => number | undefined;
  readonly set: (scope: string, firstIndex: number) => void;
};
export type BackgroundSubscribeBatch = {
  readonly batchSize: number;
  readonly delayMs: number;
  readonly onBatchSubscribed?: (owners: RO<Ev.OwnerId>) => void;
};
export type ReconcileTrigger = "start" | "pointers" | "rotation" | "forget";
export type StoreTrace =
  | {
      readonly _tag: "ReconcileSync";
      readonly trigger: ReconcileTrigger;
      readonly hydrated: boolean;
      readonly priorityOnly: boolean;
      readonly owners: number;
      readonly ms: number;
    }
  | {
      readonly _tag: "RowsRead";
      readonly scope: string;
      readonly table: string;
      readonly sqlRows: number;
      readonly merged: number;
      readonly live: number;
      readonly mergeMs: number;
      readonly ms: number;
    }
  | { readonly _tag: "RepairStarted" }
  | {
      readonly _tag: "RepairProbed";
      readonly scope: string;
      readonly index: number;
      readonly owner: Ev.OwnerId;
      readonly holdsRows: boolean;
      readonly ms: number;
    }
  | {
      readonly _tag: "RepairFinished";
      readonly moved: number;
      readonly ms: number;
    }
  | { readonly _tag: "WriteHeld"; readonly ms: number }
  | {
      readonly _tag: "UsageRead";
      readonly scope: string;
      readonly owner: Ev.OwnerId;
      readonly ms: number;
    };
export type ShardStoreOptions<
  S extends CoreSchema,
  R extends DB.ScopeRegistry<K<S>>,
> = {
  readonly db: DB.ShardDb<S>;
  readonly appOwner: Ev.AppOwner;
  readonly scopes: R;
  readonly retention?: ShardRetention;
  readonly holdWritesUntilHydrated?: boolean;
  readonly backgroundSubscribe?: BackgroundSubscribeBatch;
  readonly onTrace?: (trace: StoreTrace) => void;
};

const SYS = new Set(["ownerId", "createdAt", "updatedAt", "isDeleted"]);
const PAR = { concurrency: "unbounded" } as const;
const isLive = (r: Pick<DB.SystemColumns, "isDeleted">) => r.isDeleted !== 1;
const msOf = (t0: number) => Math.round(performance.now() - t0);
const colsOf = (row: DB.Row<DB.Columns>): DB.Columns => {
  const out: Record<string, unknown> & { id: string } = { id: row.id };
  for (const c in row) if (!SYS.has(c)) out[c] = row[c];
  return out;
};
const rowBytes = (row: DB.Row<DB.Columns>) =>
  Object.entries(row).reduce(
    (n, [c, v]) => (c !== "id" && !SYS.has(c) ? n + DB.valueBytes(v) : n),
    0,
  );
const mkMut = (
  kind: "upsert" | "update",
  table: string,
  owner: Ev.Owner,
  row: DB.Mutation["row"],
): DB.Mutation => ({ kind, table, owner, row });
const serial = (fn: () => Promise<void>) => {
  let q = Promise.resolve();
  return () => void (q = q.then(fn));
};
const addSub = (set: Set<Cb>, fn: Cb): Cb => DB.listen(set, () => fn());

export const mergeShardRows = <C extends DB.Columns>(
  rows: RO<DB.Row<C>>,
  idxMap: ReadonlyMap<Ev.OwnerId, number>,
): RO<DB.Row<C>> => {
  const win = new Map<string, { row: DB.Row<C>; i: number }>();
  for (const row of rows) {
    const i = idxMap.get(row.ownerId);
    if (i === undefined) continue;
    const prev = win.get(row.id);
    if (!prev || i > prev.i) win.set(row.id, { row, i });
  }
  return [...win.values()].map((e) => e.row);
};

export const createShardStore = <
  S extends CoreSchema,
  R extends DB.ScopeRegistry<K<S>>,
>(
  opts: ShardStoreOptions<S, R>,
): ShardStore<S, R> => {
  const { db, appOwner, scopes, onTrace, retention: retStore } = opts;
  const traced = <A, ErrT, Req>(
    eff: E.Effect<A, ErrT, Req>,
    mk: (a: A, ms: number) => StoreTrace,
  ) =>
    !onTrace
      ? eff
      : E.suspend(() => {
          const t0 = performance.now();
          return E.map(eff, (a) => (onTrace(mk(a, msOf(t0))), a));
        });
  const mut = (
    k: "upsert" | "update",
    t: string,
    o: Ev.Owner,
    r: DB.Mutation["row"],
  ) => db.mutate([mkMut(k, t, o, r)]);

  const retained = new Map<string, number | null>();
  const ptrFns = new Set<Cb>();
  const scopeFns = new Map<string, Set<Cb>>();
  const floor = new Map<string, number>();
  const localRot = new Map<string, number>();
  const rotNow = new Set<string>();
  const byKey = new Map<string, Ev.ShardOwner>();
  const byId = new Map<
    Ev.OwnerId,
    { owner: Ev.ShardOwner; scope: string; index: number }
  >();
  const used = new Map<Ev.OwnerId, Cb>();
  const pendingBg = new Map<Ev.OwnerId, Ev.Owner>();
  const scopeNames = Object.keys(scopes).filter((s): s is K<R> => s in scopes);

  const def = (s: string): DB.ScopeDefinition<K<S>> => {
    const d = scopes[s];
    if (!d) throw new UnknownScope({ scope: s });
    return d;
  };
  const isForget = (s: string) => {
    const d = def(s);
    return d.owner === "shard" && d.forget !== "never";
  };
  const isRot = (s: string) => {
    const d = def(s);
    return d.owner === "shard" && d.rotation !== null;
  };
  const derived = (s: string, i: number): Ev.ShardOwner =>
    DB.getOr(byKey, `${s}/${i}`, () => {
      const o = DB.deriveShardOwner(appOwner, [s, i]);
      byId.set(o.id, { owner: o, scope: s, index: i });
      return o;
    });
  const shardOwner = (s: string, i: number): Ev.Owner =>
    def(s).owner === "app" ? appOwner : derived(s, i);
  const ownerOf = (id: Ev.OwnerId): Ev.Owner => {
    if (id === appOwner.id) return appOwner;
    const h = byId.get(id);
    if (!h) throw new Error(`Unknown owner ${id}`);
    return h.owner;
  };
  const dropUsed = (id: Ev.OwnerId, stop = true) => {
    pendingBg.delete(id);
    if (stop) used.get(id)?.();
    used.delete(id);
  };
  const notifyVis = (only?: Iterable<string>) => {
    for (const fn of [...ptrFns]) fn();
    const sets = only
      ? [...only].flatMap((s) => (scopeFns.has(s) ? [scopeFns.get(s)!] : []))
      : scopeFns.values();
    for (const set of sets) for (const fn of [...set]) fn();
  };
  const bumpRet = (s: string, v: number) => {
    const cur = retained.get(s);
    return cur == null || v > cur ? (retained.set(s, v), true) : false;
  };
  const retain = (s: string, first: number) => {
    const saved = retStore?.get(s);
    const eff = saved === undefined ? first : Math.max(first, saved);
    retained.set(s, eff);
    if (saved !== eff) retStore?.set(s, eff);
  };
  const retStart = (s: string, active: number) => {
    const d = def(s);
    if (d.owner !== "shard" || d.forget === "never") return 0;
    const saved = retStore?.get(s);
    if (saved !== undefined) bumpRet(s, saved);
    const vis0 = DB.visibleIndexes(d, active)[0] ?? 0;
    return Math.min(retained.get(s) ?? active, vis0);
  };

  db.onOwnerDeleted?.((ownerId) => {
    dropUsed(ownerId, false);
    const aff = new Set<string>();
    const loc = byId.get(ownerId);
    if (loc) {
      aff.add(loc.scope);
      if (isForget(loc.scope)) bumpRet(loc.scope, loc.index + 1);
    }
    for (const s of scopeNames.filter(isForget)) {
      const v = retStore?.get(s);
      if (v !== undefined && bumpRet(s, v)) aff.add(s);
    }
    notifyVis(aff.size ? aff : undefined);
  });

  let bootActive: Map<string, number> | null = null;
  let syncActive = false;
  let ptrVer = 0;
  db.subscribe("shardPointer", () => {
    ptrVer += 1;
    notifyVis();
  });
  const ptrOf = (ptrs: RO<DB.Row<S["shardPointer"]>>, s: string) =>
    ptrs.find((r) => r.ownerId === appOwner.id && r.scope === s && isLive(r));
  const activeOf = (ptrs: RO<DB.Row<S["shardPointer"]>>, s: string) =>
    Math.max(ptrOf(ptrs, s)?.index ?? 0, floor.get(s) ?? 0);
  const readPointers: Eff<RO<DB.Row<S["shardPointer"]>>> = E.suspend(() => {
    const ver = ptrVer;
    return E.flatMap(db.readTable("shardPointer"), (rows) => {
      if (ver !== ptrVer) return readPointers;
      for (const s of scopeNames)
        floor.set(s, Math.max(floor.get(s) ?? 0, ptrOf(rows, s)?.index ?? 0));
      return E.succeed(rows);
    });
  });
  const activeIndex = (s: string) => E.map(readPointers, (p) => activeOf(p, s));

  const shardsWith = (s: string, active: number): Eff<RO<Shard>> => {
    const d = def(s);
    if (d.owner === "app") return E.succeed([{ index: 0, owner: appOwner }]);
    const build = (): RO<Shard> => {
      const f = retStart(s, active);
      return Array.from({ length: active - f + 1 }, (_, i) => ({
        index: f + i,
        owner: shardOwner(s, f + i),
      }));
    };
    if (d.forget === "never" || retained.has(s)) return E.sync(build);
    const saved = retStore?.get(s);
    if (saved !== undefined) return (retained.set(s, saved), E.sync(build));
    return E.map(E.forEach(d.tables, db.readTable, PAR), (local) => {
      if (!retained.has(s) && retStore?.get(s) === undefined) {
        const owners = new Set(local.flat().map((r) => r.ownerId));
        const found = Array.from({ length: active + 1 }, (_, i) => i).find(
          (i) => owners.has(shardOwner(s, i).id),
        );
        if (found !== undefined) retain(s, found);
        else retained.set(s, null);
      }
      return build();
    });
  };
  const visibleShards = (s: string) =>
    E.flatMap(activeIndex(s), (a) => shardsWith(s, a));
  const retainShards = (s: string, sh: RO<Shard>) =>
    void (isForget(s) && retain(s, sh[0]?.index ?? 0));
  const activeOwner = (s: string, sh: RO<Shard>) =>
    sh[sh.length - 1]?.owner ?? shardOwner(s, 0);
  const idxMap = (sh: RO<Shard>) =>
    new Map(sh.map((x) => [x.owner.id, x.index]));
  const newestById = <C extends DB.Columns>(
    sh: RO<Shard>,
    all: RO<DB.Row<C>>,
  ) => new Map(mergeShardRows(all, idxMap(sh)).map((r) => [r.id, r]));
  const readVis = <C extends DB.Columns>(s: string, q: Eff<RO<DB.Row<C>>>) =>
    E.map(E.all([visibleShards(s), q]), ([sh, all]) => {
      const idx = idxMap(sh);
      const vis = all.filter((r) => idx.has(r.ownerId));
      return vis.sort(
        (a, b) => (idx.get(b.ownerId) ?? 0) - (idx.get(a.ownerId) ?? 0),
      );
    });
  const withOwnerIds = <A>(s: string, fn: (ids: RO<Ev.OwnerId>) => Eff<A>) =>
    E.flatMap(visibleShards(s), (sh) => fn(sh.map((x) => x.owner.id)));

  type Memo<T extends K<S>> = {
    s: string;
    all: RO<DB.Row<S[T]>>;
    k: string;
    live: RO<DB.Row<S[T]>>;
    m: number;
  };
  const liveMemo: { [T in K<S>]?: Memo<T> } = {};
  const patchMuts = (
    t: string,
    cur: DB.Row<DB.Columns>,
    active: Ev.Owner,
    p: Readonly<Record<string, unknown>>,
  ) => {
    if (!Object.keys(p).some((c) => cur[c] !== p[c])) return [];
    if (cur.ownerId === active.id)
      return [mkMut("update", t, active, { ...p, id: cur.id })];
    const up = mkMut("upsert", t, active, { ...colsOf(cur), ...p, id: cur.id });
    const del = mkMut("update", t, ownerOf(cur.ownerId), {
      id: cur.id,
      isDeleted: true,
    });
    return [up, del];
  };

  const perScopeShards = () =>
    E.flatMap(readPointers, (ptrs) => {
      if (!bootActive) {
        bootActive = new Map();
        if (!opts.holdWritesUntilHydrated && !db.isOwnerSynced(appOwner.id))
          for (const s of scopeNames) {
            const idx = ptrOf(ptrs, s)?.index;
            if (idx != null) bootActive.set(s, idx);
          }
      }
      const one = (s: K<R>) =>
        E.map(shardsWith(s, activeOf(ptrs, s)), (sh) => [s, sh] as const);
      return E.forEach(scopeNames, one, PAR);
    });
  const selectOwners = (
    per: RO<readonly [string, RO<Shard>]>,
    prio: boolean,
  ) => {
    const by = new Map<Ev.OwnerId, Ev.Owner>([[appOwner.id, appOwner]]);
    const block = prio && !opts.holdWritesUntilHydrated;
    for (const [s, sh] of per) {
      const active = sh[sh.length - 1]?.index ?? 0;
      let first = retStart(s, active);
      if (block && isRot(s))
        first = Math.max(
          first,
          Math.min(Math.max(0, active - 1), bootActive?.get(s) ?? 0),
        );
      for (const x of sh) if (x.index >= first) by.set(x.owner.id, x.owner);
    }
    return [...by.values()];
  };

  let bgTimer: ReturnType<typeof setTimeout> | null = null;
  const drainBg = () => {
    bgTimer = null;
    const b = opts.backgroundSubscribe;
    if (!b || !pendingBg.size) return;
    let n = 0;
    for (const [id, o] of pendingBg) {
      pendingBg.delete(id);
      if (!used.has(id)) {
        used.set(id, db.useOwner(o));
        if (++n >= b.batchSize) break;
      }
    }
    if (pendingBg.size) bgTimer = setTimeout(drainBg, b.delayMs);
    else if (n) b.onBatchSubscribed?.([...used.keys()]);
  };
  const applyUsed = (wanted: RO<Ev.Owner>, imm: RO<Ev.Owner>) => {
    const wIds = new Set(wanted.map((o) => o.id));
    const iIds = new Set(imm.map((o) => o.id));
    const b = opts.backgroundSubscribe;
    for (const id of [...pendingBg.keys()])
      if (!wIds.has(id)) pendingBg.delete(id);
    for (const o of wanted) {
      if (used.has(o.id)) continue;
      if (b && !iIds.has(o.id)) pendingBg.set(o.id, o);
      else {
        pendingBg.delete(o.id);
        used.set(o.id, db.useOwner(o));
      }
    }
    for (const id of [...used.keys()]) if (!wIds.has(id)) dropUsed(id);
    if (!pendingBg.size && bgTimer) {
      clearTimeout(bgTimer);
      bgTimer = null;
    } else if (pendingBg.size && b && !bgTimer)
      bgTimer = setTimeout(drainBg, b.delayMs);
  };

  let isHyd = false;
  let watching = false;
  const hydFns = new Set<Cb>();
  const evalSync = (per: RO<readonly [string, RO<Shard>]>) => {
    const prio = selectOwners(per, true);
    return { prio, ready: isHyd || prio.every((o) => db.isOwnerSynced(o.id)) };
  };
  const checkHyd: Eff<boolean> = E.gen(function* () {
    if (isHyd) return true;
    if (!db.isOwnerSynced(appOwner.id)) return false;
    const per = yield* perScopeShards();
    const { prio, ready } = evalSync(per);
    if (!ready) return false;
    if (isHyd) return true;
    isHyd = true;
    for (const [s, sh] of per) retainShards(s, sh);
    hydFns.forEach((fn) => fn());
    hydFns.clear();
    if (syncActive) applyUsed(selectOwners(per, false), prio);
    return true;
  });
  const watchHyd = () => {
    if (watching) return;
    watching = true;
    const stop = db.subscribeOwnerSync(
      serial(async () => void ((await E.runPromise(checkHyd)) && stop())),
    );
  };
  const subHyd = (fn: Cb): Cb => {
    if (isHyd) return DB.noop;
    hydFns.add(fn);
    watchHyd();
    void E.runPromise(checkHyd);
    return () => void hydFns.delete(fn);
  };
  const whenHyd: Eff<void> = E.flatMap(checkHyd, (x) =>
    x ? E.void : E.callback<void>((res) => E.sync(subHyd(() => res(E.void)))),
  );
  const whenSynced = (id: Ev.OwnerId): Eff<void> =>
    E.callback<void>((res) => {
      const check = () => db.isOwnerSynced(id) && (stop(), res(E.void));
      const stop = db.subscribeOwnerSync(check);
      check();
      return E.sync(stop);
    });
  const beforeWrite: Eff<void> = opts.holdWritesUntilHydrated
    ? E.suspend(() =>
        isHyd
          ? E.void
          : traced(whenHyd, (_, ms) => ({ _tag: "WriteHeld", ms })),
      )
    : E.void;

  const reconcile = (trigger: ReconcileTrigger): Eff<void> => {
    const eff = E.map(perScopeShards(), (per) => {
      syncActive = true;
      const { prio, ready } = evalSync(per);
      applyUsed(ready ? selectOwners(per, false) : prio, prio);
      if (!ready) watchHyd();
      return !ready;
    });
    return E.asVoid(
      traced(eff, (priorityOnly, ms) => ({
        _tag: "ReconcileSync",
        trigger,
        hydrated: isHyd,
        priorityOnly,
        owners: used.size,
        ms,
      })),
    );
  };

  const lock = Semaphore.makeUnsafe(1);
  const movePtr = (s: string, index: number): Eff<void, Err> =>
    E.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const row = { id: shardPointerId(s), scope: s, index, rotatedAtMs: now };
      yield* mut("upsert", "shardPointer", appOwner, row);
      ptrVer += 1;
      floor.set(s, Math.max(floor.get(s) ?? 0, index));
      localRot.set(s, now);
      yield* reconcile("rotation");
    });
  const rotateOk = (s: string): Eff<number, Err> =>
    lock.withPermits(1)(
      E.gen(function* () {
        if (!isRot(s)) return yield* activeIndex(s);
        retainShards(s, yield* visibleShards(s));
        const next = (yield* activeIndex(s)) + 1;
        yield* movePtr(s, next);
        return next;
      }),
    );

  const writeOne = (
    s: string,
    t: string,
    k: "upsert" | "update",
    r: DB.Mutation["row"],
  ) =>
    E.andThen(
      beforeWrite,
      E.flatMap(
        visibleShards(s),
        (sh) => (retainShards(s, sh), mut(k, t, activeOwner(s, sh), r)),
      ),
    );
  const readNewest = <T extends K<S>>(s: string, t: T, ids: RO<string>) => {
    const q = ids.length ? db.readCopies(t, ids) : E.succeed([]);
    return E.andThen(
      beforeWrite,
      E.map(E.all([q, visibleShards(s)]), ([all, sh]) => ({
        sh,
        active: activeOwner(s, sh),
        newest: newestById(sh, all),
      })),
    );
  };
  const notFound = (scope: string, table: string, id: string) =>
    E.fail(new RowNotFound({ scope, table, id }));

  const rows: ShardStore<S, R>["rows"] = (s, t) =>
    E.suspend(() => {
      const t0 = onTrace ? performance.now() : 0;
      return E.map(E.all([visibleShards(s), db.readTable(t)]), ([sh, all]) => {
        const t1 = onTrace ? performance.now() : 0;
        const k = `${sh[0]?.index ?? -1}:${sh[sh.length - 1]?.index ?? -1}:${sh.length}`;
        let c = liveMemo[t];
        if (!c || c.s !== s || c.all !== all || c.k !== k) {
          const merged =
            sh.length === 1
              ? all.filter((r) => r.ownerId === sh[0]!.owner.id)
              : mergeShardRows(all, idxMap(sh));
          c = liveMemo[t] = {
            s,
            all,
            k,
            live: merged.filter(isLive),
            m: merged.length,
          };
        }
        onTrace?.({
          _tag: "RowsRead",
          scope: s,
          table: t,
          sqlRows: all.length,
          merged: c.m,
          live: c.live.length,
          mergeMs: msOf(t1),
          ms: msOf(t0),
        });
        return c.live;
      });
    });

  const update: ShardStore<S, R>["update"] = (s, t, id, p) =>
    E.gen(function* () {
      const { sh, active, newest } = yield* readNewest(s, t, [id]);
      const cur = newest.get(id);
      if (!cur || !isLive(cur)) return yield* notFound(s, t, id);
      retainShards(s, sh);
      const ms = patchMuts(t, cur, active, p);
      if (ms.length) yield* db.mutate(ms);
    });

  const write: ShardStore<S, R>["write"] = (s, t, ws) => {
    if (!ws.length) return E.void;
    return E.gen(function* () {
      const uIds = ws.flatMap((w) => (w.kind === "update" ? [w.id] : []));
      const { sh, active, newest } = yield* readNewest(s, t, uIds);
      retainShards(s, sh);
      const here = new Set<string>();
      const ms: DB.Mutation[] = [];
      for (const w of ws) {
        if (w.kind === "insert") {
          ms.push(mkMut("upsert", t, active, w.row));
          here.add(w.row.id);
        } else if (here.has(w.id)) {
          ms.push(mkMut("update", t, active, { ...w.patch, id: w.id }));
        } else {
          const cur = newest.get(w.id);
          const p =
            cur && isLive(cur) ? patchMuts(t, cur, active, w.patch) : [];
          if (p.length) {
            ms.push(...p);
            here.add(w.id);
          }
        }
      }
      if (ms.length) yield* db.mutate(ms);
    });
  };

  const remove: ShardStore<S, R>["remove"] = (s, t, id) =>
    E.gen(function* () {
      const cur = (yield* readNewest(s, t, [id])).newest.get(id);
      if (!cur) return yield* notFound(s, t, id);
      if (isLive(cur))
        yield* mut("update", t, ownerOf(cur.ownerId), { id, isDeleted: true });
    });

  const ingest: ShardStore<S, R>["ingest"] = (s, t, incoming) =>
    E.gen(function* () {
      if (!incoming.length) return { ingested: 0 };
      yield* whenHyd;
      const sh = yield* visibleShards(s);
      for (const x of sh) yield* whenSynced(x.owner.id);
      const known = newestById(sh, yield* db.readTable(t));
      const fresh = incoming.filter((r) => {
        const p = known.get(r.id);
        return isLive(r) && (!p || (isLive(p) && p.updatedAt < r.updatedAt));
      });
      if (!fresh.length) return { ingested: 0 };
      const curSh = yield* visibleShards(s);
      retainShards(s, curSh);
      const d = def(s);
      const rule = d.owner === "shard" ? d.rotation : null;
      let owner = activeOwner(s, curSh);
      let chunk: Array<DB.Row<DB.Columns>> = [];
      const flush = () => {
        if (!chunk.length) return E.void;
        const ms = chunk.map((r) => mkMut("upsert", t, owner, colsOf(r)));
        chunk = [];
        return db.mutate(ms);
      };
      let { mutations, bytes } = rule
        ? yield* db.ownerUsage(owner.id)
        : { mutations: 0, bytes: 0 };
      for (const row of fresh) {
        const sz = rule ? rowBytes(row) : 0;
        const over = () =>
          rule &&
          mutations > 0 &&
          (mutations + 1 > rule.maxMutations || bytes + sz > rule.maxBytes);
        while (over()) {
          yield* flush();
          owner = shardOwner(s, yield* rotateOk(s));
          ({ mutations, bytes } = yield* db.ownerUsage(owner.id));
        }
        chunk.push(row);
        mutations += 1;
        bytes += sz;
      }
      yield* flush();
      return { ingested: fresh.length };
    });

  const maybeRotate: ShardStore<S, R>["maybeRotate"] = (s) =>
    E.gen(function* () {
      const no = (
        reason: "fixed" | "belowThreshold" | "cooldown",
      ): RotationOutcome => ({
        rotated: false,
        reason,
      });
      const d = def(s);
      if (d.owner === "app" || !d.rotation) return no("fixed");
      const rot = d.rotation;
      const active = shardOwner(s, yield* activeIndex(s));
      const u = yield* traced(db.ownerUsage(active.id), (_, ms) => ({
        _tag: "UsageRead",
        scope: s,
        owner: active.id,
        ms,
      }));
      if (u.bytes < rot.maxBytes && u.mutations < rot.maxMutations)
        return no("belowThreshold");
      const now = yield* Clock.currentTimeMillis;
      const ats = [ptrOf(yield* readPointers, s)?.rotatedAtMs, localRot.get(s)];
      const hot = ats.some(
        (a) => typeof a === "number" && now - a < rot.cooldownMs,
      );
      if (rotNow.has(s) || hot) return no("cooldown");
      rotNow.add(s);
      const res = E.map(
        rotateOk(s),
        (index): RotationOutcome => ({ rotated: true, index }),
      );
      return yield* E.ensuring(
        res,
        E.sync(() => rotNow.delete(s)),
      );
    });

  const probeScope = (s: K<R>) => {
    const stops: Cb[] = [];
    const probe = (i: number) => {
      const o = shardOwner(s, i);
      const eff = E.gen(function* () {
        stops.push(db.useOwner(o));
        yield* whenSynced(o.id);
        const ts = yield* E.forEach(def(s).tables, db.readTable);
        return ts.some((l) => l.some((r) => r.ownerId === o.id));
      });
      return traced(eff, (holdsRows, ms) => ({
        _tag: "RepairProbed",
        scope: s,
        index: i,
        owner: o.id,
        holdsRows,
        ms,
      }));
    };
    const body = E.gen(function* () {
      let top = yield* activeIndex(s);
      while (yield* probe(top + 1)) top += 1;
      return yield* lock.withPermits(1)(
        E.gen(function* () {
          const to = Math.max(top, yield* activeIndex(s));
          const from = ptrOf(yield* readPointers, s)?.index ?? 0;
          if (to <= from) return null;
          yield* movePtr(s, to);
          return { scope: s, from, to };
        }),
      );
    });
    return E.ensuring(
      body,
      E.sync(() => stops.forEach((u) => u())),
    );
  };

  const forget: ShardStore<S, R>["forget"] = (only) =>
    E.gen(function* () {
      const out: ForgottenShard[] = [];
      for (const s of only === undefined ? scopeNames : [only]) {
        const d = def(s);
        if (d.owner !== "shard" || d.forget === "never") continue;
        const [vis, active, tables] = yield* E.all([
          visibleShards(s),
          activeIndex(s),
          E.forEach(d.tables, db.readTable),
        ]);
        const local = new Set(tables.flat().map((r) => r.ownerId));
        const idxs = DB.forgottenIndexes(d, active).filter(
          (i) => i >= (vis[0]?.index ?? 0) || local.has(derived(s, i).id),
        );
        for (const index of idxs) {
          const owner = derived(s, index);
          dropUsed(owner.id);
          const del = yield* E.result(db.deleteOwner(owner));
          if (del._tag === "Failure") {
            yield* reconcile("forget");
            notifyVis(new Set([s, ...out.map((f) => f.scope)]));
            return yield* E.fail(del.failure);
          }
          retain(s, index + 1);
          out.push({ scope: s, index });
        }
      }
      if (out.length) notifyVis(new Set(out.map((f) => f.scope)));
      return out;
    });

  const subTables = <T extends K<S>>(
    s: string,
    tables: RO<K<S>>,
    fn: Cb,
    f?: WhereF<S, T>,
  ): Cb => {
    const scUnsub =
      def(s).owner === "app"
        ? DB.noop
        : addSub(
            DB.getOr(scopeFns, s, () => new Set()),
            fn,
          );
    const subT = (t: K<S>) =>
      t === f?.table
        ? db.subscribeWhere(f.table, f.column, f.values, fn, f)
        : db.subscribe(t, fn);
    const uns = [scUnsub, ...tables.map(subT)];
    return () => uns.forEach((u) => u());
  };

  const followPointers: ShardStore<S, R>["followPointers"] = (onRot) => {
    const seen = new Map<string, number>();
    const step = E.gen(function* () {
      yield* reconcile("pointers");
      const ptrs = yield* readPointers;
      for (const s of scopeNames) {
        if (def(s).owner === "app") continue;
        const index = activeOf(ptrs, s);
        const prev = seen.get(s);
        seen.set(s, index);
        if (prev !== undefined && prev !== index) onRot({ scope: s, index });
      }
    });
    const enqueue = serial(() => E.runPromise(step));
    enqueue();
    return addSub(ptrFns, enqueue);
  };

  return {
    appOwner,
    activeIndex,
    shardOwner,
    visibleShards,
    rows,
    copies: (s, t) => readVis(s, db.readTable(t)),
    copiesOf: (s, t, id) => readVis(s, db.readCopies(t, [id])),
    copiesOfIds: (s, t, ids) => readVis(s, db.readCopies(t, ids)),
    copiesWhere: (s, t, c, v, o) => readVis(s, db.readCopiesWhere(t, c, v, o)),
    oldestWhere: (s, t, c, v, by) =>
      withOwnerIds(s, (ids) => db.readOldest(t, c, v, ids, by)),
    highest: (s, t, c) => withOwnerIds(s, (ids) => db.readHighest(t, c, ids)),
    insert: (s, t, r, o) =>
      writeOne(s, t, "upsert", o?.revive ? { ...r, isDeleted: false } : r),
    insertRemoved: (s, t, r) =>
      writeOne(s, t, "update", { ...r, isDeleted: true }),
    update,
    write,
    remove,
    ingest,
    foreignRows: (t, o) =>
      E.map(db.readTable(t), (all) => all.filter((r) => r.ownerId === o)),
    rotate: rotateOk,
    maybeRotate,
    syncOwners: () => E.map(perScopeShards(), (p) => selectOwners(p, false)),
    hydrationOwners: () =>
      E.map(perScopeShards(), (p) => selectOwners(p, true)),
    subscribedOwners: () => [...used.keys()],
    reconcileSync: () => reconcile("start"),
    hydrated: checkHyd,
    subscribeHydration: subHyd,
    repairPointers: () =>
      E.gen(function* () {
        yield* whenHyd;
        onTrace?.({ _tag: "RepairStarted" });
        const all = yield* traced(
          E.forEach(scopeNames.filter(isRot), probeScope, PAR),
          (r, ms) => ({
            _tag: "RepairFinished",
            moved: r.filter((x) => x !== null).length,
            ms,
          }),
        );
        return all.filter((r) => r !== null);
      }),
    forget,
    subscribe: (s, fn) => subTables(s, def(s).tables, fn),
    subscribeTable: (s, t, fn) => subTables(s, [t], fn),
    subscribeWhere: (s, f, fn) => subTables(s, def(s).tables, fn, f),
    subscribePointers: (fn) => addSub(ptrFns, fn),
    followPointers,
  };
};
