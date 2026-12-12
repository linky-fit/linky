import type { Owner, OwnerId, ShardOwner, SqliteBoolean } from "@evolu/common";
import { Effect, Schema } from "effect";

type Eff<A, E = never> = Effect.Effect<A, E>;
type RO<T> = ReadonlyArray<T>;

export interface SystemColumns {
  readonly ownerId: OwnerId;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly isDeleted: SqliteBoolean | null;
}

export type Columns = { readonly id: string } & Readonly<
  Record<string, unknown>
>;
export type DbSchema = Readonly<Record<string, Columns>>;
export type Row<C extends Columns> = { readonly id: C["id"] } & {
  readonly [K in Exclude<keyof C, "id">]: C[K] | null;
} & SystemColumns;
type NullableKeys<C> = {
  [K in keyof C]: null extends C[K] ? K : never;
}[keyof C];
export type WriteRow<C extends Columns> = { readonly id: C["id"] } & {
  readonly [K in Exclude<keyof C, NullableKeys<C> | "id">]: C[K];
} & { readonly [K in NullableKeys<C>]?: C[K] };
export type Patch<C extends Columns> = {
  readonly [K in Exclude<keyof C, "id">]?: C[K];
};
export interface OwnerUsage {
  readonly mutations: number;
  readonly bytes: number;
}
const utf8 = new TextEncoder();
export const valueBytes = (v: unknown): number =>
  v == null
    ? 0
    : typeof v === "string"
      ? utf8.encode(v).length
      : String(v).length;

export interface Mutation {
  readonly kind: "upsert" | "update";
  readonly table: string;
  readonly owner: Owner;
  readonly row: Columns & { readonly isDeleted?: boolean };
}
export interface CopiesWhereOptions {
  readonly matchTombstones?: boolean;
}

export const copiesMatching = <
  R extends SystemColumns & { readonly id: string },
>(
  rows: RO<R>,
  column: string,
  values: RO<string>,
  { matchTombstones = false }: CopiesWhereOptions = {},
): RO<R> => {
  const wanted = new Set<unknown>(values);
  const matched = new Set(
    rows
      .filter(
        (r) =>
          (matchTombstones || r.isDeleted !== 1) &&
          wanted.has(Reflect.get(r, column)),
      )
      .map((r) => r.id),
  );
  return rows.filter((r) => matched.has(r.id));
};

export const oldestPerValue = <
  R extends SystemColumns & { readonly id: string },
>(
  rows: RO<R>,
  column: string,
  values: RO<string>,
  thenBy: string,
): RO<R> => {
  const wanted = new Set<unknown>(values);
  const oldest = new Map<unknown, R>();
  const key = (v: unknown) => (v == null ? "" : String(v));
  for (const r of rows) {
    const cv: unknown = Reflect.get(r, column);
    if (!wanted.has(cv)) continue;
    const cur = oldest.get(cv);
    const rs = r.createdAt.slice(0, 19);
    const cs = cur?.createdAt.slice(0, 19);
    if (
      !cur ||
      rs < cs! ||
      (rs === cs && key(Reflect.get(r, thenBy)) < key(Reflect.get(cur, thenBy)))
    )
      oldest.set(cv, r);
  }
  return [...oldest.values()];
};

export const derivedReads = <S extends DbSchema>(
  readTable: ShardDb<S>["readTable"],
): Pick<ShardDb<S>, "readCopies" | "readCopiesWhere" | "readOldest"> => ({
  readCopies: (t, ids) => {
    if (ids.length === 0) return Effect.succeed([]);
    const wanted = new Set<string>(ids);
    return Effect.map(readTable(t), (rows) =>
      rows.filter((r) => wanted.has(r.id)),
    );
  },
  readCopiesWhere: (t, c, vals, o) =>
    vals.length === 0
      ? Effect.succeed([])
      : Effect.map(readTable(t), (rows) => copiesMatching(rows, c, vals, o)),
  readOldest: (t, c, vals, ownerIds, by) => {
    if (vals.length === 0 || ownerIds.length === 0) return Effect.succeed([]);
    const owners = new Set(ownerIds);
    return Effect.map(readTable(t), (rows) =>
      oldestPerValue(
        rows.filter((r) => owners.has(r.ownerId)),
        c,
        vals,
        by,
      ),
    );
  },
});

export class ShardDbError extends Schema.TaggedError<ShardDbError>()(
  "ShardDbError",
  {
    table: Schema.String,
    message: Schema.String,
  },
) {}

export interface ShardDb<S extends DbSchema> {
  readonly readTable: <T extends keyof S & string>(t: T) => Eff<RO<Row<S[T]>>>;
  readonly readCopies: <T extends keyof S & string>(
    t: T,
    ids: RO<string>,
  ) => Eff<RO<Row<S[T]>>>;
  readonly readCopiesWhere: <T extends keyof S & string>(
    t: T,
    col: keyof S[T] & string,
    vals: RO<string>,
    opts?: CopiesWhereOptions,
  ) => Eff<RO<Row<S[T]>>>;
  readonly readOldest: <T extends keyof S & string>(
    t: T,
    col: keyof S[T] & string,
    vals: RO<string>,
    ownerIds: RO<OwnerId>,
    thenBy: keyof S[T] & string,
  ) => Eff<RO<Row<S[T]>>>;
  readonly readHighest: <T extends keyof S & string>(
    t: T,
    col: keyof S[T] & string,
    ownerIds: RO<OwnerId>,
  ) => Eff<ReadonlyMap<string, number>>;
  readonly mutate: (mutations: RO<Mutation>) => Eff<void, ShardDbError>;
  readonly subscribe: (table: keyof S & string, fn: () => void) => () => void;
  readonly subscribeWhere: <T extends keyof S & string>(
    t: T,
    col: keyof S[T] & string,
    vals: RO<string>,
    fn: () => void,
    opts?: CopiesWhereOptions,
  ) => () => void;
  readonly useOwner: (owner: Owner) => () => void;
  readonly isOwnerSynced: (ownerId: OwnerId) => boolean;
  readonly subscribeOwnerSync: (fn: () => void) => () => void;
  readonly ownerUsage: (ownerId: OwnerId) => Eff<OwnerUsage>;
  readonly deleteOwner: (owner: ShardOwner) => Eff<void, ShardDbError>;
  readonly onOwnerDeleted?: (fn: (ownerId: OwnerId) => void) => () => void;
}
