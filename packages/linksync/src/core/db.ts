import * as Ev from "@evolu/common";
import { hmac } from "@noble/hashes/hmac.js";
import { sha512 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { Clock, Effect as E, Schema } from "effect";

type Eff<A, Err = never> = E.Effect<A, Err>;
type RO<T> = ReadonlyArray<T>;
type K<O> = keyof O & string;

export const noop = (): void => {};
export const listen = <T>(s: Set<T>, fn: T): (() => void) => (
  s.add(fn),
  () => void s.delete(fn)
);
export const getOr = <Key, V>(m: Map<Key, V>, k: Key, mk: () => V): V => {
  let v = m.get(k);
  if (v === undefined) m.set(k, (v = mk()));
  return v;
};

// --- Owner derivation ---
const secretOf = (m: string): Ev.OwnerSecret | null => {
  const n = m.normalize("NFKD").trim().toLowerCase().split(/\s+/u).join(" ");
  const p = Ev.Mnemonic.fromUnknown(n);
  return p.ok ? Ev.mnemonicToOwnerSecret(p.value) : null;
};
export const appOwnerFromMnemonic = (m: string): Ev.AppOwner | null => {
  const s = secretOf(m);
  return s ? Ev.createAppOwner(s) : null;
};
export const laneOwnerFromMnemonic = (m: string): Ev.ShardOwner | null => {
  const s = secretOf(m);
  return s ? Ev.createShardOwner(s) : null;
};

type CreateHmac = (
  alg: "sha512",
  key: Uint8Array,
) => { update(msg: Uint8Array): { digest(): Uint8Array } };
const isCreateHmac = (v: unknown): v is CreateHmac => typeof v === "function";
const slip21Master = utf8ToBytes("Symmetric key seed");

// react-native-quick-crypto installs OpenSSL's createHmac on globalThis.crypto.
const hmacSha512 = (): ((k: Uint8Array, m: Uint8Array) => Uint8Array) => {
  const c: unknown = globalThis.crypto;
  const fn: unknown =
    typeof c === "object" && c !== null ? Reflect.get(c, "createHmac") : null;
  return isCreateHmac(fn)
    ? (k, m) => new Uint8Array(fn("sha512", k).update(m).digest())
    : (k, m) => hmac(sha512, k, m);
};
export const deriveShardOwner = (
  appOwner: Ev.AppOwner,
  path: RO<string | number>,
): Ev.ShardOwner => {
  const mac = hmacSha512();
  const child = (n: Uint8Array, l: string | number) =>
    mac(n.subarray(0, 32), utf8ToBytes(`\0${l}`));
  const slip21 = (seed: Uint8Array, ls: RO<string | number>) =>
    ls.reduce(child, mac(slip21Master, seed));
  const ev = slip21(slip21(appOwner.encryptionKey, path).subarray(32), [
    "Evolu",
  ]);
  const key = (l: string) => child(ev, l).slice(32);
  const idB = Ev.OwnerIdBytes.orThrow(key("OwnerIdBytes").slice(0, 16));
  return {
    type: "ShardOwner",
    id: Ev.ownerIdBytesToOwnerId(idB),
    encryptionKey: Ev.OwnerEncryptionKey.orThrow(key("OwnerEncryptionKey")),
    writeKey: Ev.OwnerWriteKey.orThrow(key("OwnerWriteKey").slice(0, 16)),
  };
};

// --- Scopes ---
export type ForgetPolicy = "never" | { readonly keepNewest: number };
export interface RotationRule {
  readonly maxBytes: number;
  readonly maxMutations: number;
  readonly cooldownMs: number;
}
export interface AppScope<Table extends string> {
  readonly owner: "app";
  readonly tables: RO<Table>;
}
export interface ShardScope<Table extends string> {
  readonly owner: "shard";
  readonly tables: RO<Table>;
  readonly rotation: RotationRule | null;
  readonly forget: ForgetPolicy;
}
export type ScopeDefinition<Table extends string> =
  | AppScope<Table>
  | ShardScope<Table>;
export type ScopeRegistry<Table extends string = string> = Readonly<
  Record<string, ScopeDefinition<Table>>
>;
export const appScope = <T extends string>(tables: RO<T>): AppScope<T> => ({
  owner: "app",
  tables,
});
export const shardScope = <T extends string>(
  def: Omit<ShardScope<T>, "owner">,
): ShardScope<T> => ({ owner: "shard", ...def });
const range = (a: number, b: number): RO<number> =>
  a > b ? [] : Array.from({ length: b - a + 1 }, (_, i) => a + i);
export const keepNewest = (s: ScopeDefinition<string>): number =>
  s.owner === "shard" && s.forget !== "never" ? s.forget.keepNewest : Infinity;
const firstKept = (s: ScopeDefinition<string>, active: number) =>
  Math.max(0, active - keepNewest(s) + 1);
export const visibleIndexes = (
  s: ScopeDefinition<string>,
  active: number,
): RO<number> =>
  s.owner === "app" ? [0] : range(firstKept(s, active), active);
export const forgottenIndexes = (
  s: ScopeDefinition<string>,
  active: number,
): RO<number> => range(0, firstKept(s, active) - 1);

// --- ShardDb port ---
export interface SystemColumns {
  readonly ownerId: Ev.OwnerId;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly isDeleted: Ev.SqliteBoolean | null;
}
export type Columns = { readonly id: string } & Readonly<
  Record<string, unknown>
>;
export type DbSchema = Readonly<Record<string, Columns>>;
export type Row<C extends Columns> = { readonly id: C["id"] } & {
  readonly [P in Exclude<keyof C, "id">]: C[P] | null;
} & SystemColumns;
type NullableKeys<C> = {
  [P in keyof C]: null extends C[P] ? P : never;
}[keyof C];
export type WriteRow<C extends Columns> = { readonly id: C["id"] } & {
  readonly [P in Exclude<keyof C, NullableKeys<C> | "id">]: C[P];
} & { readonly [P in NullableKeys<C>]?: C[P] };
export type Patch<C extends Columns> = {
  readonly [P in Exclude<keyof C, "id">]?: C[P];
};
export interface OwnerUsage {
  readonly mutations: number;
  readonly bytes: number;
}
export interface Mutation {
  readonly kind: "upsert" | "update";
  readonly table: string;
  readonly owner: Ev.Owner;
  readonly row: Columns & { readonly isDeleted?: boolean };
}
export interface CopiesWhereOptions {
  readonly matchTombstones?: boolean;
}
export class ShardDbError extends Schema.TaggedError<ShardDbError>()(
  "ShardDbError",
  { table: Schema.String, message: Schema.String },
) {}

export interface ShardDb<S extends DbSchema> {
  readonly readTable: <T extends K<S>>(t: T) => Eff<RO<Row<S[T]>>>;
  readonly readCopies: <T extends K<S>>(
    t: T,
    ids: RO<string>,
  ) => Eff<RO<Row<S[T]>>>;
  readonly readCopiesWhere: <T extends K<S>>(
    t: T,
    col: K<S[T]>,
    vals: RO<string>,
    opts?: CopiesWhereOptions,
  ) => Eff<RO<Row<S[T]>>>;
  readonly readOldest: <T extends K<S>>(
    t: T,
    col: K<S[T]>,
    vals: RO<string>,
    ownerIds: RO<Ev.OwnerId>,
    thenBy: K<S[T]>,
  ) => Eff<RO<Row<S[T]>>>;
  readonly readHighest: <T extends K<S>>(
    t: T,
    col: K<S[T]>,
    ownerIds: RO<Ev.OwnerId>,
  ) => Eff<ReadonlyMap<string, number>>;
  readonly mutate: (mutations: RO<Mutation>) => Eff<void, ShardDbError>;
  readonly subscribe: (table: K<S>, fn: () => void) => () => void;
  readonly subscribeWhere: <T extends K<S>>(
    t: T,
    col: K<S[T]>,
    vals: RO<string>,
    fn: () => void,
    opts?: CopiesWhereOptions,
  ) => () => void;
  readonly useOwner: (owner: Ev.Owner) => () => void;
  readonly isOwnerSynced: (ownerId: Ev.OwnerId) => boolean;
  readonly subscribeOwnerSync: (fn: () => void) => () => void;
  readonly ownerUsage: (ownerId: Ev.OwnerId) => Eff<OwnerUsage>;
  readonly deleteOwner: (owner: Ev.ShardOwner) => Eff<void, ShardDbError>;
  readonly onOwnerDeleted?: (fn: (ownerId: Ev.OwnerId) => void) => () => void;
}

const utf8 = new TextEncoder();
export const valueBytes = (v: unknown): number =>
  v == null
    ? 0
    : typeof v === "string"
      ? utf8.encode(v).length
      : String(v).length;

export const oldestPerValue = <
  R extends SystemColumns & { readonly id: string },
>(
  rows: RO<R>,
  col: string,
  vals: RO<string>,
  thenBy: string,
): RO<R> => {
  const want = new Set<unknown>(vals);
  const oldest = new Map<unknown, R>();
  const tie = (r: R) => String(Reflect.get(r, thenBy) ?? "");
  for (const r of rows) {
    const cv: unknown = Reflect.get(r, col);
    if (!want.has(cv)) continue;
    const cur = oldest.get(cv);
    const rs = r.createdAt.slice(0, 19);
    const cs = cur?.createdAt.slice(0, 19);
    if (!cur || rs < cs! || (rs === cs && tie(r) < tie(cur))) oldest.set(cv, r);
  }
  return [...oldest.values()];
};

// --- InMemoryShardDb ---
export interface InMemoryShardDb<S extends DbSchema> extends ShardDb<S> {
  readonly usedOwners: () => RO<Ev.OwnerId>;
  readonly finishSync: (ownerId: Ev.OwnerId) => void;
}
export type TableColumns<S extends DbSchema> = {
  readonly [T in keyof S]: RO<K<S[T]>>;
};

export const makeInMemoryShardDb = <S extends DbSchema>(
  tableColumns: TableColumns<S>,
  options: { readonly holdSync?: boolean } = {},
): InMemoryShardDb<S> => {
  const tables = new Map<string, Map<string, Row<Columns>>>();
  const snaps = new Map<string, RO<Row<Columns>>>();
  const usage = new Map<Ev.OwnerId, { mutations: number; bytes: number }>();
  type H = { o: Ev.OwnerId; t: string; id: string; c: string; v: unknown };
  let hist: H[] = [];
  const subs = new Map<string, Set<() => void>>();
  const used = new Map<Ev.OwnerId, number>();
  const synced = new Set<Ev.OwnerId>();
  const syncFns = new Set<() => void>();
  const delFns = new Set<(id: Ev.OwnerId) => void>();

  const rowsOf = (t: string) => getOr(tables, t, () => new Map());
  const notify = (t: string) => subs.get(t)?.forEach((fn) => fn());
  const subscribe = (t: string, fn: () => void) =>
    listen(
      getOr(subs, t, () => new Set()),
      fn,
    );

  const apply = (m: Mutation, iso: string) => {
    const rows = rowsOf(m.table);
    const key = `${m.owner.id}/${m.row.id}`;
    const prev = rows.get(key);
    const { isDeleted: del, ...cols } = m.row;
    const unset = Object.fromEntries(
      (tableColumns[m.table] ?? [])
        .filter((c) => prev?.[c] === undefined)
        .map((c) => [c, null]),
    );
    const isDeleted =
      del === undefined ? (prev?.isDeleted ?? null) : del ? 1 : 0;
    const base = { ownerId: m.owner.id, createdAt: prev?.createdAt ?? iso };
    rows.set(key, {
      ...unset,
      ...prev,
      ...cols,
      ...base,
      updatedAt: iso,
      isDeleted,
    });
    snaps.delete(m.table);
    const cur = usage.get(m.owner.id) ?? { mutations: 0, bytes: 0 };
    const bytes = Object.entries(m.row).reduce(
      (n, [c, v]) => (c === "id" ? n : n + valueBytes(v)),
      0,
    );
    usage.set(m.owner.id, {
      mutations: cur.mutations + 1,
      bytes: cur.bytes + bytes,
    });
    for (const [c, v] of Object.entries(cols))
      hist.push({ o: m.owner.id, t: m.table, id: m.row.id, c, v });
  };

  function readTable<T extends K<S>>(t: T): Eff<RO<Row<S[T]>>>;
  function readTable(t: string): Eff<RO<Row<Columns>>> {
    return E.sync(() => getOr(snaps, t, () => [...rowsOf(t).values()]));
  }

  return {
    readTable,
    readCopies: (t, ids) => {
      if (!ids.length) return E.succeed([]);
      const want = new Set<string>(ids);
      return E.map(readTable(t), (rs) => rs.filter((r) => want.has(r.id)));
    },
    readCopiesWhere: (t, c, vals, o) => {
      if (!vals.length) return E.succeed([]);
      const want = new Set<unknown>(vals);
      const match = (r: Row<Columns>) =>
        (o?.matchTombstones || r.isDeleted !== 1) &&
        want.has(Reflect.get(r, c));
      return E.map(readTable(t), (rs) => {
        const ids = new Set(rs.filter(match).map((r) => r.id));
        return rs.filter((r) => ids.has(r.id));
      });
    },
    readOldest: (t, c, vals, owners, by) => {
      if (!vals.length || !owners.length) return E.succeed([]);
      const set = new Set(owners);
      return E.map(readTable(t), (rs) =>
        oldestPerValue(
          rs.filter((r) => set.has(r.ownerId)),
          c,
          vals,
          by,
        ),
      );
    },
    readHighest: (t, c, ownerIds) =>
      E.sync(() => {
        const set = new Set(ownerIds);
        const hi = new Map<string, number>();
        for (const e of hist)
          if (e.t === t && e.c === c && set.has(e.o) && typeof e.v === "number")
            if (e.v > (hi.get(e.id) ?? -Infinity)) hi.set(e.id, e.v);
        return hi;
      }),
    mutate: (ms) =>
      E.map(Clock.currentTimeMillis, (now) => {
        const iso = new Date(now).toISOString();
        ms.forEach((m) => apply(m, iso));
        new Set(ms.map((m) => m.table)).forEach(notify);
      }),
    subscribe,
    subscribeWhere: (t, _c, _v, fn) => subscribe(t, fn),
    useOwner: (o) => {
      used.set(o.id, (used.get(o.id) ?? 0) + 1);
      return () => {
        const n = (used.get(o.id) ?? 1) - 1;
        if (n <= 0) used.delete(o.id);
        else used.set(o.id, n);
      };
    },
    ownerUsage: (id) =>
      E.sync(() => usage.get(id) ?? { mutations: 0, bytes: 0 }),
    deleteOwner: (o) =>
      E.sync(() => {
        for (const [t, rows] of tables) {
          for (const [k, r] of rows) if (r.ownerId === o.id) rows.delete(k);
          snaps.delete(t);
          notify(t);
        }
        usage.delete(o.id);
        hist = hist.filter((e) => e.o !== o.id);
        used.delete(o.id);
        delFns.forEach((fn) => fn(o.id));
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
