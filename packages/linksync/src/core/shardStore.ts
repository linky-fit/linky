import type * as Ev from "@evolu/common";
import { createIdFromString } from "@evolu/common";
import { Clock, Duration, Effect, Schema, Semaphore } from "effect";
import { deriveShardOwner } from "./owner";
import * as Sc from "./scope";
import * as DB from "./ShardDb";

type Eff<A, E = never> = Effect.Effect<A, E>;
type K<R> = keyof R & string;
type Tbl<
  R extends Sc.ScopeRegistry,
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

export interface Shard {
  readonly index: number;
  readonly owner: Ev.Owner;
}
export type RotationOutcome =
  | { readonly rotated: true; readonly index: number }
  | {
      readonly rotated: false;
      readonly reason: "fixed" | "belowThreshold" | "cooldown";
    };
export interface ShardRotation<Scope extends string = string> {
  readonly scope: Scope;
  readonly index: number;
}
export interface PointerRepair<Scope extends string = string> {
  readonly scope: Scope;
  readonly from: number;
  readonly to: number;
}
export interface ForgottenShard {
  readonly scope: string;
  readonly index: number;
}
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

type ReadSc<S extends CoreSchema, R extends Sc.ScopeRegistry<K<S>>> = <
  A extends K<R>,
  T extends Tbl<R, A>,
>(
  s: A,
  t: T,
) => Res<S[T]>;

export interface ShardStore<
  S extends CoreSchema,
  R extends Sc.ScopeRegistry<K<S>>,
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

export interface ShardRetention {
  readonly get: (scope: string) => number | undefined;
  readonly set: (scope: string, firstIndex: number) => void;
}
export interface BackgroundSubscribeBatch {
  readonly batchSize: number;
  readonly delayMs: number;
  readonly onBatchSubscribed?: (owners: RO<Ev.OwnerId>) => void;
}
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
export interface ShardStoreOptions<
  S extends CoreSchema,
  R extends Sc.ScopeRegistry<K<S>>,
> {
  readonly db: DB.ShardDb<S>;
  readonly appOwner: Ev.AppOwner;
  readonly scopes: R;
  readonly retention?: ShardRetention;
  readonly holdWritesUntilHydrated?: boolean;
  readonly backgroundSubscribe?: BackgroundSubscribeBatch;
  readonly onTrace?: (trace: StoreTrace) => void;
}

const SYS = new Set(["ownerId", "createdAt", "updatedAt", "isDeleted"]);
const isLive = (r: Pick<DB.SystemColumns, "isDeleted">) => r.isDeleted !== 1;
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
const addSub = (set: Set<Cb>, fn: Cb): Cb => {
  const w = () => fn();
  set.add(w);
  return () => void set.delete(w);
};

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
  R extends Sc.ScopeRegistry<K<S>>,
>(
  opts: ShardStoreOptions<S, R>,
): ShardStore<S, R> => {
  const { db, appOwner, scopes, onTrace } = opts;
  const traced = <A, E, Req>(
    eff: Effect.Effect<A, E, Req>,
    mk: (a: A, ms: number) => StoreTrace,
  ) =>
    !onTrace
      ? eff
      : Effect.map(
          Effect.timed(eff),
          ([t, a]) => (onTrace(mk(a, Math.round(Duration.toMillis(t)))), a),
        );
  const mut = (
    kind: "upsert" | "update",
    t: string,
    o: Ev.Owner,
    row: DB.Mutation["row"],
  ) => db.mutate([mkMut(kind, t, o, row)]);

  const retained = new Map<string, number>();
  const initScopes = new Set<string>();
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

  const def = (s: string): Sc.ScopeDefinition<K<S>> => {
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
  const derived = (s: string, i: number): Ev.ShardOwner => {
    const k = `${s}/${i}`;
    let o = byKey.get(k);
    if (!o) {
      o = deriveShardOwner(appOwner, [s, i]);
      byKey.set(k, o);
      byId.set(o.id, { owner: o, scope: s, index: i });
    }
    return o;
  };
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
  const addScopeFn = (s: string, fn: Cb): Cb => {
    if (def(s).owner === "app") return () => {};
    let set = scopeFns.get(s);
    if (!set) scopeFns.set(s, (set = new Set()));
    return addSub(set, fn);
  };
  const retOf = (s: string) => opts.retention?.get(s);
  const syncRet = (s: string) => {
    const v = retOf(s);
    if (v !== undefined && v > (retained.get(s) ?? -1)) retained.set(s, v);
    return v;
  };
  const retain = (s: string, first: number) => {
    const saved = retOf(s);
    const eff = saved === undefined ? first : Math.max(first, saved);
    retained.set(s, eff);
    if (saved !== eff) opts.retention?.set(s, eff);
  };
  const retStart = (s: string, active: number) => {
    const d = def(s);
    const win0 = Sc.visibleIndexes(d, active)[0] ?? 0;
    if (d.owner !== "shard" || d.forget === "never") return win0;
    syncRet(s);
    return Math.min(retained.get(s) ?? active, win0);
  };

  db.onOwnerDeleted?.((ownerId) => {
    dropUsed(ownerId, false);
    const aff = new Set<string>();
    const loc = byId.get(ownerId);
    if (loc) {
      aff.add(loc.scope);
      if (
        isForget(loc.scope) &&
        (retained.get(loc.scope) ?? -1) < loc.index + 1
      ) {
        retained.set(loc.scope, loc.index + 1);
        initScopes.add(loc.scope);
      }
    }
    for (const s of scopeNames.filter(isForget)) {
      const prev = retained.get(s);
      if (syncRet(s) !== undefined) {
        initScopes.add(s);
        if (retained.get(s) !== prev) aff.add(s);
      }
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
  const readPointers: Eff<RO<DB.Row<S["shardPointer"]>>> = Effect.suspend(
    () => {
      const ver = ptrVer;
      return Effect.flatMap(db.readTable("shardPointer"), (rows) => {
        if (ver !== ptrVer) return readPointers;
        for (const s of scopeNames)
          floor.set(s, Math.max(floor.get(s) ?? 0, ptrOf(rows, s)?.index ?? 0));
        return Effect.succeed(rows);
      });
    },
  );
  const activeIndex = (s: string) =>
    Effect.map(readPointers, (p) => activeOf(p, s));

  const shardsWith = (s: string, active: number): Eff<RO<Shard>> => {
    const d = def(s);
    if (d.owner === "app")
      return Effect.succeed([{ index: 0, owner: appOwner }]);
    const build = (): RO<Shard> => {
      const first = retStart(s, active);
      return Array.from({ length: active - first + 1 }, (_, i) => ({
        index: first + i,
        owner: shardOwner(s, first + i),
      }));
    };
    if (d.forget === "never" || initScopes.has(s)) return Effect.sync(build);
    if (retOf(s) !== undefined) {
      initScopes.add(s);
      return Effect.sync(build);
    }
    return Effect.map(
      Effect.forEach(d.tables, db.readTable, { concurrency: "unbounded" }),
      (local) => {
        if (!initScopes.has(s) && retOf(s) === undefined) {
          const owners = new Set(local.flat().map((r) => r.ownerId));
          for (let i = 0; i <= active; i++)
            if (owners.has(shardOwner(s, i).id)) {
              retain(s, i);
              break;
            }
        }
        initScopes.add(s);
        return build();
      },
    );
  };

  const visibleShards = (s: string) =>
    Effect.flatMap(activeIndex(s), (a) => shardsWith(s, a));
  const retainShards = (s: string, sh: RO<Shard>) =>
    void (isForget(s) && retain(s, sh[0]?.index ?? 0));
  const activeOwner = (s: string, sh: RO<Shard>) =>
    sh[sh.length - 1]?.owner ?? shardOwner(s, 0);
  const idxMap = (sh: RO<Shard>) =>
    new Map(sh.map((x) => [x.owner.id, x.index]));
  const newestFirst = <C extends DB.Columns>(
    sh: RO<Shard>,
    all: RO<DB.Row<C>>,
  ) => {
    const idx = idxMap(sh);
    return all
      .filter((r) => idx.has(r.ownerId))
      .sort((a, b) => (idx.get(b.ownerId) ?? 0) - (idx.get(a.ownerId) ?? 0));
  };
  const readVis = <C extends DB.Columns>(s: string, q: Eff<RO<DB.Row<C>>>) =>
    Effect.map(Effect.all([visibleShards(s), q]), ([sh, all]) =>
      newestFirst(sh, all),
    );
  const withOwnerIds = <A>(s: string, fn: (ids: RO<Ev.OwnerId>) => Eff<A>) =>
    Effect.flatMap(visibleShards(s), (sh) => fn(sh.map((x) => x.owner.id)));

  const liveMemo: {
    [T in K<S>]?: {
      s: string;
      all: RO<DB.Row<S[T]>>;
      k: string;
      live: RO<DB.Row<S[T]>>;
      m: number;
    };
  } = {};
  const patchMuts = (
    t: string,
    cur: DB.Row<DB.Columns>,
    active: Ev.Owner,
    patch: Readonly<Record<string, unknown>>,
  ) =>
    !Object.keys(patch).some((c) => cur[c] !== patch[c])
      ? []
      : cur.ownerId === active.id
        ? [mkMut("update", t, active, { ...patch, id: cur.id })]
        : [
            mkMut("upsert", t, active, {
              ...colsOf(cur),
              ...patch,
              id: cur.id,
            }),
            mkMut("update", t, ownerOf(cur.ownerId), {
              id: cur.id,
              isDeleted: true,
            }),
          ];

  const perScopeShards = () =>
    Effect.flatMap(readPointers, (ptrs) => {
      if (!bootActive) {
        bootActive = new Map();
        if (!opts.holdWritesUntilHydrated && !db.isOwnerSynced(appOwner.id))
          for (const s of scopeNames) {
            const idx = ptrOf(ptrs, s)?.index;
            if (idx != null) bootActive.set(s, idx);
          }
      }
      return Effect.forEach(
        scopeNames,
        (s) =>
          Effect.map(
            shardsWith(s, activeOf(ptrs, s)),
            (sh) => [s, sh] as const,
          ),
        { concurrency: "unbounded" },
      );
    });
  const selectOwners = (
    per: RO<readonly [string, RO<Shard>]>,
    prio: boolean,
  ) => {
    const by = new Map<Ev.OwnerId, Ev.Owner>([[appOwner.id, appOwner]]);
    const block = prio && !opts.holdWritesUntilHydrated;
    for (const [s, sh] of per) {
      const active = sh[sh.length - 1]?.index ?? 0;
      let first = isForget(s) ? retStart(s, active) : 0;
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
    for (const o of wanted)
      if (!used.has(o.id)) {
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
  const checkHyd: Eff<boolean> = Effect.gen(function* () {
    if (isHyd) return true;
    if (!db.isOwnerSynced(appOwner.id)) return false;
    const per = yield* perScopeShards();
    const req = selectOwners(per, true);
    if (!req.every((o) => db.isOwnerSynced(o.id))) return false;
    if (isHyd) return true;
    isHyd = true;
    for (const [s, sh] of per) retainShards(s, sh);
    hydFns.forEach((fn) => fn());
    hydFns.clear();
    if (syncActive) applyUsed(selectOwners(per, false), req);
    return true;
  });
  const watchHyd = () => {
    if (watching) return;
    watching = true;
    const stop = db.subscribeOwnerSync(
      serial(async () => {
        if (await Effect.runPromise(checkHyd)) stop();
      }),
    );
  };
  const subHyd = (fn: Cb): Cb => {
    if (isHyd) return () => {};
    hydFns.add(fn);
    watchHyd();
    void Effect.runPromise(checkHyd);
    return () => void hydFns.delete(fn);
  };
  const whenHyd: Eff<void> = Effect.flatMap(checkHyd, (ok) =>
    ok
      ? Effect.void
      : Effect.callback<void>((res) =>
          Effect.sync(subHyd(() => res(Effect.void))),
        ),
  );
  const beforeWrite: Eff<void> = opts.holdWritesUntilHydrated
    ? Effect.suspend(() =>
        isHyd
          ? Effect.void
          : traced(whenHyd, (_, ms) => ({ _tag: "WriteHeld", ms })),
      )
    : Effect.void;

  const reconcile = (trigger: ReconcileTrigger): Eff<void> =>
    traced(
      Effect.map(perScopeShards(), (per) => {
        syncActive = true;
        const prio = selectOwners(per, true);
        const ready = isHyd || prio.every((o) => db.isOwnerSynced(o.id));
        applyUsed(ready ? selectOwners(per, false) : prio, prio);
        if (!ready) watchHyd();
        return !ready;
      }),
      (priorityOnly, ms) => ({
        _tag: "ReconcileSync",
        trigger,
        hydrated: isHyd,
        priorityOnly,
        owners: used.size,
        ms,
      }),
    ).pipe(Effect.asVoid);

  const lock = Semaphore.makeUnsafe(1);
  const movePtr = (s: string, index: number): Eff<void, Err> =>
    Effect.flatMap(Clock.currentTimeMillis, (now) =>
      Effect.andThen(
        mut("upsert", "shardPointer", appOwner, {
          id: shardPointerId(s),
          scope: s,
          index,
          rotatedAtMs: now,
        }),
        Effect.suspend(() => {
          ptrVer += 1;
          floor.set(s, Math.max(floor.get(s) ?? 0, index));
          localRot.set(s, now);
          return reconcile("rotation");
        }),
      ),
    );
  const rotate = (s: string): Eff<number, Err | UnknownScope> =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        if (!isRot(s)) return yield* activeIndex(s);
        retainShards(s, yield* visibleShards(s));
        const next = (yield* activeIndex(s)) + 1;
        yield* movePtr(s, next);
        return next;
      }),
    );

  const whenSynced = (id: Ev.OwnerId): Eff<void> =>
    Effect.callback<void>((res) => {
      const check = () => {
        if (db.isOwnerSynced(id)) {
          stop();
          res(Effect.void);
        }
      };
      const stop = db.subscribeOwnerSync(check);
      check();
      return Effect.sync(stop);
    });
  const writeOne = (
    s: string,
    t: string,
    kind: "upsert" | "update",
    row: DB.Mutation["row"],
  ) =>
    Effect.andThen(
      beforeWrite,
      Effect.flatMap(visibleShards(s), (sh) => {
        retainShards(s, sh);
        return mut(kind, t, activeOwner(s, sh), row);
      }),
    );
  const readNewest = <T extends K<S>>(s: string, t: T, ids: RO<string>) =>
    Effect.andThen(
      beforeWrite,
      Effect.map(
        Effect.all([
          ids.length ? db.readCopies(t, ids) : Effect.succeed([]),
          visibleShards(s),
        ]),
        ([all, sh]) => {
          const newest = new Map<string, DB.Row<DB.Columns>>();
          for (const c of newestFirst(sh, all))
            if (!newest.has(c.id)) newest.set(c.id, c);
          return { sh, active: activeOwner(s, sh), newest };
        },
      ),
    );

  const subTables = <T extends K<S>>(
    s: string,
    tables: RO<K<S>>,
    fn: Cb,
    f?: WhereF<S, T>,
  ): Cb => {
    const uns = [
      addScopeFn(s, fn),
      ...tables.map((t) =>
        t === f?.table
          ? db.subscribeWhere(f.table, f.column, f.values, fn, f)
          : db.subscribe(t, fn),
      ),
    ];
    return () => uns.forEach((u) => u());
  };
  const subPtrs = (fn: Cb): Cb => addSub(ptrFns, fn);

  const probeScope = (s: K<R>) =>
    Effect.scoped(
      Effect.gen(function* () {
        let top = yield* activeIndex(s);
        const probe = (i: number) =>
          traced(
            Effect.gen(function* () {
              const o = shardOwner(s, i);
              yield* Effect.acquireRelease(
                Effect.sync(() => db.useOwner(o)),
                (u) => Effect.sync(u),
              );
              yield* whenSynced(o.id);
              return (yield* Effect.forEach(def(s).tables, db.readTable)).some(
                (l) => l.some((r) => r.ownerId === o.id),
              );
            }),
            (holdsRows, ms): StoreTrace => ({
              _tag: "RepairProbed",
              scope: s,
              index: i,
              owner: shardOwner(s, i).id,
              holdsRows,
              ms,
            }),
          );
        while (yield* probe(top + 1)) top += 1;
        return yield* lock.withPermits(1)(
          Effect.gen(function* () {
            const to = Math.max(top, yield* activeIndex(s));
            const from = ptrOf(yield* readPointers, s)?.index ?? 0;
            if (to <= from) return null;
            yield* movePtr(s, to);
            return { scope: s, from, to };
          }),
        );
      }),
    );

  return {
    appOwner,
    activeIndex,
    shardOwner,
    visibleShards,
    rows: (s, t) =>
      Effect.map(
        Effect.timed(Effect.all([visibleShards(s), db.readTable(t)])),
        ([took, [sh, all]]) => {
          const t0 = onTrace ? performance.now() : 0;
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
          if (onTrace) {
            const mergeMs = performance.now() - t0;
            onTrace({
              _tag: "RowsRead",
              scope: s,
              table: t,
              sqlRows: all.length,
              merged: c.m,
              live: c.live.length,
              mergeMs: Math.round(mergeMs),
              ms: Math.round(Duration.toMillis(took) + mergeMs),
            });
          }
          return c.live;
        },
      ),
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
    update: (s, t, id, p) =>
      Effect.flatMap(
        readNewest(s, t, [id]),
        ({ sh, active, newest }): Eff<void, Err | RowNotFound> => {
          const cur = newest.get(id);
          if (!cur || !isLive(cur))
            return Effect.fail(new RowNotFound({ scope: s, table: t, id }));
          retainShards(s, sh);
          const ms = patchMuts(t, cur, active, p);
          return ms.length ? db.mutate(ms) : Effect.void;
        },
      ),
    write: (s, t, ws) =>
      !ws.length
        ? Effect.void
        : Effect.flatMap(
            readNewest(
              s,
              t,
              ws.flatMap((w) => (w.kind === "update" ? [w.id] : [])),
            ),
            ({ sh, active, newest }) => {
              retainShards(s, sh);
              const here = new Set<string>();
              const ms: DB.Mutation[] = [];
              for (const w of ws) {
                if (w.kind === "insert") {
                  ms.push(mkMut("upsert", t, active, w.row));
                  here.add(w.row.id);
                } else if (here.has(w.id))
                  ms.push(mkMut("update", t, active, { ...w.patch, id: w.id }));
                else {
                  const cur = newest.get(w.id);
                  const p =
                    cur && isLive(cur)
                      ? patchMuts(t, cur, active, w.patch)
                      : [];
                  if (p.length) {
                    ms.push(...p);
                    here.add(w.id);
                  }
                }
              }
              return ms.length ? db.mutate(ms) : Effect.void;
            },
          ),
    remove: (s, t, id) =>
      Effect.flatMap(
        readNewest(s, t, [id]),
        ({ newest }): Eff<void, Err | RowNotFound> => {
          const cur = newest.get(id);
          if (!cur)
            return Effect.fail(new RowNotFound({ scope: s, table: t, id }));
          return isLive(cur)
            ? mut("update", t, ownerOf(cur.ownerId), { id, isDeleted: true })
            : Effect.void;
        },
      ),
    ingest: (s, t, incoming) =>
      Effect.gen(function* () {
        if (!incoming.length) return { ingested: 0 };
        yield* whenHyd;
        const sh = yield* visibleShards(s);
        for (const x of sh) yield* whenSynced(x.owner.id);
        const known = new Map(
          mergeShardRows(yield* db.readTable(t), idxMap(sh)).map((r) => [
            r.id,
            r,
          ]),
        );
        const fresh = incoming.filter((r) => {
          const prev = known.get(r.id);
          return (
            isLive(r) &&
            (!prev || (isLive(prev) && prev.updatedAt < r.updatedAt))
          );
        });
        if (!fresh.length) return { ingested: 0 };
        retainShards(s, yield* visibleShards(s));
        const d = def(s);
        const rule = d.owner === "shard" ? d.rotation : null;
        let owner = shardOwner(s, yield* activeIndex(s));
        const flush = (rows: RO<DB.Row<DB.Columns>>) =>
          rows.length
            ? db.mutate(rows.map((r) => mkMut("upsert", t, owner, colsOf(r))))
            : Effect.void;
        let { mutations, bytes } = rule
          ? yield* db.ownerUsage(owner.id)
          : { mutations: 0, bytes: 0 };
        let chunk: Array<DB.Row<DB.Columns>> = [];
        for (const row of fresh) {
          const size = rule ? rowBytes(row) : 0;
          while (
            rule &&
            mutations > 0 &&
            (mutations + 1 > rule.maxMutations || bytes + size > rule.maxBytes)
          ) {
            yield* flush(chunk);
            chunk = [];
            owner = shardOwner(
              s,
              yield* rotate(s).pipe(
                Effect.catchTag("UnknownScope", (e) => Effect.die(e)),
              ),
            );
            ({ mutations, bytes } = yield* db.ownerUsage(owner.id));
          }
          chunk.push(row);
          mutations += 1;
          bytes += size;
        }
        yield* flush(chunk);
        return { ingested: fresh.length };
      }),
    foreignRows: (t, o) =>
      Effect.map(db.readTable(t), (all) => all.filter((r) => r.ownerId === o)),
    rotate,
    maybeRotate: (s) =>
      Effect.gen(function* () {
        const d = def(s);
        if (d.owner === "app" || !d.rotation)
          return { rotated: false, reason: "fixed" };
        const active = shardOwner(s, yield* activeIndex(s));
        const u = yield* traced(
          db.ownerUsage(active.id),
          (_, ms): StoreTrace => ({
            _tag: "UsageRead",
            scope: s,
            owner: active.id,
            ms,
          }),
        );
        if (
          u.bytes < d.rotation.maxBytes &&
          u.mutations < d.rotation.maxMutations
        )
          return { rotated: false, reason: "belowThreshold" };
        const now = yield* Clock.currentTimeMillis;
        const recent = [
          ptrOf(yield* readPointers, s)?.rotatedAtMs,
          localRot.get(s),
        ].some(
          (at) => typeof at === "number" && now - at < d.rotation!.cooldownMs,
        );
        if (recent || rotNow.has(s))
          return { rotated: false, reason: "cooldown" };
        rotNow.add(s);
        return yield* Effect.ensuring(
          Effect.map(
            rotate(s),
            (index): RotationOutcome => ({ rotated: true, index }),
          ),
          Effect.sync(() => rotNow.delete(s)),
        );
      }),
    syncOwners: () =>
      Effect.map(perScopeShards(), (p) => selectOwners(p, false)),
    hydrationOwners: () =>
      Effect.map(perScopeShards(), (p) => selectOwners(p, true)),
    subscribedOwners: () => [...used.keys()],
    reconcileSync: () => reconcile("start"),
    hydrated: checkHyd,
    subscribeHydration: subHyd,
    repairPointers: () =>
      Effect.andThen(
        whenHyd,
        Effect.suspend(() => {
          onTrace?.({ _tag: "RepairStarted" });
          return Effect.map(
            traced(
              Effect.forEach(scopeNames.filter(isRot), probeScope, {
                concurrency: "unbounded",
              }),
              (all, ms): StoreTrace => ({
                _tag: "RepairFinished",
                moved: all.filter((r) => r !== null).length,
                ms,
              }),
            ),
            (all) => all.filter((r) => r !== null),
          );
        }),
      ),
    forget: (only) =>
      Effect.gen(function* () {
        const out: ForgottenShard[] = [];
        for (const s of only === undefined ? scopeNames : [only]) {
          const d = def(s);
          if (d.owner !== "shard" || d.forget === "never") continue;
          const [vis, active, tables] = yield* Effect.all([
            visibleShards(s),
            activeIndex(s),
            Effect.forEach(d.tables, db.readTable),
          ]);
          const local = new Set(tables.flat().map((r) => r.ownerId));
          for (const index of Sc.forgottenIndexes(d, active).filter(
            (i) => i >= (vis[0]?.index ?? 0) || local.has(derived(s, i).id),
          )) {
            const owner = derived(s, index);
            dropUsed(owner.id);
            const del = yield* Effect.result(db.deleteOwner(owner));
            if (del._tag === "Failure") {
              yield* reconcile("forget");
              notifyVis(new Set([s, ...out.map((f) => f.scope)]));
              return yield* Effect.fail(del.failure);
            }
            retain(s, index + 1);
            initScopes.add(s);
            out.push({ scope: s, index });
          }
        }
        if (out.length) notifyVis(new Set(out.map((f) => f.scope)));
        return out;
      }),
    subscribe: (s, fn) => subTables(s, def(s).tables, fn),
    subscribeTable: (s, t, fn) => subTables(s, [t], fn),
    subscribeWhere: (s, f, fn) => subTables(s, def(s).tables, fn, f),
    subscribePointers: subPtrs,
    followPointers: (onRot) => {
      const seen = new Map<string, number>();
      const enqueue = serial(() =>
        Effect.runPromise(
          Effect.andThen(
            reconcile("pointers"),
            Effect.map(readPointers, (ptrs) => {
              for (const s of scopeNames) {
                if (def(s).owner === "app") continue;
                const index = activeOf(ptrs, s);
                const prev = seen.get(s);
                seen.set(s, index);
                if (prev !== undefined && prev !== index)
                  onRot({ scope: s, index });
              }
            }),
          ),
        ),
      );
      enqueue();
      return subPtrs(enqueue);
    },
  };
};
