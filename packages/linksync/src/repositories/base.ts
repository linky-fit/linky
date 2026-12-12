import * as Ev from "@evolu/common";
import { Effect } from "effect";
import * as C from "../core";
import * as M from "../model";

type Eff<A, E = never> = Effect.Effect<A, E>;
export type TableOf<Scope extends M.LinkyScope> =
  M.LinkyScopes[Scope]["tables"][number];

interface BaseRepository<IdT, Out, In, P> {
  readonly all: Eff<ReadonlyArray<Out>>;
  readonly byId: (id: IdT) => Eff<Out | null>;
  readonly insert: (row: In) => Eff<void, C.ShardDbError>;
  readonly insertIfAbsent: (row: In) => Eff<boolean, C.ShardDbError>;
  readonly removeIfAbsent: (
    row: { readonly id: IdT } & P,
  ) => Eff<boolean, C.ShardDbError>;
  readonly update: (
    id: IdT,
    patch: P,
  ) => Eff<void, C.ShardDbError | C.RowNotFound>;
  readonly remove: (id: IdT) => Eff<void, C.ShardDbError | C.RowNotFound>;
  readonly maybeRotate: Eff<void>;
  readonly subscribe: (listener: () => void) => () => void;
}
export type TableRepository<Col extends C.Columns> = BaseRepository<
  Col["id"],
  C.Row<Col>,
  C.WriteRow<Col>,
  C.Patch<Col>
>;

export const tableRepository = <
  Scope extends M.LinkyScope,
  T extends TableOf<Scope>,
>(
  store: M.LinkyStore,
  scope: Scope,
  table: T,
): TableRepository<M.LinkyDbSchema[T]> => {
  const maybeRotate = store.maybeRotate(scope).pipe(
    Effect.catchTag("UnknownScope", (e) => Effect.die(e)),
    Effect.catchTag("ShardDbError", (e) =>
      Effect.logWarning(`shard rotation of ${scope} failed`, e),
    ),
    Effect.forkDetach({ startImmediately: true }),
    Effect.asVoid,
  );
  const after = <E>(w: Eff<void, E>) => Effect.andThen(w, maybeRotate);
  const ifAbsent = (
    id: M.LinkyDbSchema[T]["id"],
    w: Eff<void, C.ShardDbError>,
  ) =>
    Effect.flatMap(store.copiesOf(scope, table, id), (c) =>
      c.length ? Effect.succeed(false) : Effect.as(after(w), true),
    );
  return {
    all: store.rows(scope, table),
    byId: (id) =>
      Effect.map(store.copiesOf(scope, table, id), ([n]) =>
        !n || n.isDeleted === 1 ? null : n,
      ),
    insert: (row) => after(store.insert(scope, table, row, { revive: true })),
    insertIfAbsent: (row) => ifAbsent(row.id, store.insert(scope, table, row)),
    removeIfAbsent: (row) =>
      ifAbsent(row.id, store.insertRemoved(scope, table, row)),
    update: (id, patch) => after(store.update(scope, table, id, patch)),
    remove: (id) => after(store.remove(scope, table, id)),
    maybeRotate,
    subscribe: (fn) => store.subscribeTable(scope, table, fn),
  };
};

export type DomainValue<V> = V extends null
  ? null
  : V extends Ev.Id
    ? V
    : V extends Ev.SqliteBoolean
      ? boolean
      : V extends string
        ? string
        : V extends number
          ? number
          : V;

export interface RecordMeta {
  readonly ownerId: Ev.OwnerId;
  readonly createdAt: string;
  readonly updatedAt: string;
}
type NullableKeys<Col> = {
  [K in keyof Col]: null extends Col[K] ? K : never;
}[keyof Col];
export type DomainRow<Col extends C.Columns> = { readonly id: Col["id"] } & {
  readonly [K in Exclude<keyof Col, "id">]: DomainValue<Col[K]> | null;
} & RecordMeta;
export type DomainWriteRow<Col extends C.Columns> = {
  readonly id: Col["id"];
} & {
  readonly [K in Exclude<keyof Col, NullableKeys<Col> | "id">]: DomainValue<
    Col[K]
  >;
} & { readonly [K in NullableKeys<Col>]?: DomainValue<Col[K]> | undefined };
export type DomainPatch<Col extends C.Columns> = {
  readonly [K in Exclude<keyof Col, "id">]?: DomainValue<Col[K]> | undefined;
};
export type DomainTableRepository<Col extends C.Columns> = BaseRepository<
  Col["id"],
  DomainRow<Col>,
  DomainWriteRow<Col>,
  DomainPatch<Col>
>;

type BoolCols = {
  readonly [T in M.LinkyTable]?: {
    readonly [K in keyof M.LinkyDbSchema[T] as NonNullable<
      M.LinkyDbSchema[T][K]
    > extends Ev.SqliteBoolean
      ? K
      : never]: true;
  };
};
const BOOL_COLS: BoolCols = {
  contact: { nameSetByUser: true, lnAddressSetByUser: true },
  listing: { priceByAgreement: true },
  cashuOperation: { locked: true },
  onchainTransfer: { refundToSender: true, isTest: true },
};
const boolsOf = (t: M.LinkyTable): Readonly<Record<string, true>> =>
  BOOL_COLS[t] ?? {};

export function toDomainRow<T extends M.LinkyTable>(
  table: T,
  row: C.Row<M.LinkyDbSchema[T]>,
): DomainRow<M.LinkyDbSchema[T]>;
export function toDomainRow(
  table: M.LinkyTable,
  row: C.Row<C.Columns>,
): DomainRow<C.Columns> {
  const bools = boolsOf(table);
  const out: Record<string, unknown> & RecordMeta & { id: string } = {
    id: row.id,
    ownerId: row.ownerId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  for (const c of M.linkyTableColumns[table])
    if (c !== "id") {
      const v = row[c];
      out[c] = c in bools ? (v === null ? null : v === Ev.sqliteTrue) : v;
    }
  return out;
}

const encodeCols = (
  table: M.LinkyTable,
  input: Readonly<Record<string, unknown>>,
  mode: "insert" | "patch",
): Eff<Record<string, unknown>, C.ShardDbError> => {
  const cols: Readonly<Record<string, Ev.StandardSchemaV1>> =
    M.LinkySchema[table];
  const bools = boolsOf(table);
  const out: Record<string, unknown> = {};
  const fail = (message: string) =>
    Effect.fail(new C.ShardDbError({ table, message }));
  for (const [c, raw] of Object.entries(input)) {
    if (raw === undefined) continue;
    const type = cols[c];
    if (!type) return fail(`unknown column ${c}`);
    if (c in bools && raw !== null && typeof raw !== "boolean")
      return fail(`invalid ${c}`);
    const wire =
      c in bools
        ? raw === null
          ? null
          : raw
            ? Ev.sqliteTrue
            : Ev.sqliteFalse
        : raw;
    const res = type["~standard"].validate(wire);
    if (res instanceof Promise || res.issues !== undefined)
      return fail(`invalid ${c}`);
    out[c] = res.value;
  }
  if (mode === "insert")
    for (const [c, type] of Object.entries(cols))
      if (!(c in out)) {
        const res = type["~standard"].validate(null);
        if (res instanceof Promise || res.issues !== undefined)
          return fail(`missing ${c}`);
      }
  return Effect.succeed(out);
};

function enc<T extends M.LinkyTable>(
  t: T,
  i: DomainWriteRow<M.LinkyDbSchema[T]>,
  m: "insert",
): Eff<C.WriteRow<M.LinkyDbSchema[T]>, C.ShardDbError>;
function enc<T extends M.LinkyTable>(
  t: T,
  i: { readonly id: M.LinkyDbSchema[T]["id"] } & DomainPatch<
    M.LinkyDbSchema[T]
  >,
  m: "patch",
): Eff<
  { readonly id: M.LinkyDbSchema[T]["id"] } & C.Patch<M.LinkyDbSchema[T]>,
  C.ShardDbError
>;
function enc<T extends M.LinkyTable>(
  t: T,
  i: DomainPatch<M.LinkyDbSchema[T]>,
  m: "onlyPatch",
): Eff<C.Patch<M.LinkyDbSchema[T]>, C.ShardDbError>;
function enc(
  t: M.LinkyTable,
  i: Readonly<Record<string, unknown>>,
  m: "insert" | "patch" | "onlyPatch",
) {
  const eff = encodeCols(t, i, m === "insert" ? "insert" : "patch");
  return m === "onlyPatch"
    ? eff
    : Effect.map(eff, (out) => ({ id: i.id, ...out }));
}

export const domainTableRepository = <
  Scope extends M.LinkyScope,
  T extends TableOf<Scope>,
>(
  store: M.LinkyStore,
  scope: Scope,
  table: T,
): DomainTableRepository<M.LinkyDbSchema[T]> => {
  const raw = tableRepository(store, scope, table);
  return {
    all: Effect.map(raw.all, (rows) => rows.map((r) => toDomainRow(table, r))),
    byId: (id) =>
      Effect.map(raw.byId(id), (r) => (r ? toDomainRow(table, r) : null)),
    insert: (row) => Effect.flatMap(enc(table, row, "insert"), raw.insert),
    insertIfAbsent: (row) =>
      Effect.flatMap(enc(table, row, "insert"), raw.insertIfAbsent),
    removeIfAbsent: (row) =>
      Effect.flatMap(enc(table, row, "patch"), raw.removeIfAbsent),
    update: (id, patch) =>
      Effect.flatMap(enc(table, patch, "onlyPatch"), (e) => raw.update(id, e)),
    remove: raw.remove,
    maybeRotate: raw.maybeRotate,
    subscribe: raw.subscribe,
  };
};
