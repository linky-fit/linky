import { Effect } from "effect";
import type {
  Columns,
  Patch,
  Row,
  RowNotFound,
  RowWrite,
  ShardDbError,
  WriteRow,
} from "../core";
import type { LinkyDbSchema } from "../model/schema";
import type { LinkyScope, LinkyScopes } from "../model/scopes";
import type { LinkyStore } from "../model/store";

export type TableOf<Scope extends LinkyScope> =
  LinkyScopes[Scope]["tables"][number];

/** The shape every repository shares: rows merged across shards, writes to the active one. */
export interface TableRepository<C extends Columns> {
  readonly all: Effect.Effect<ReadonlyArray<Row<C>>>;
  readonly byId: (id: C["id"]) => Effect.Effect<Row<C> | null>;
  /** Writes a live row into the active shard, reviving a removed copy there, then runs `maybeRotate`. */
  readonly insert: (row: WriteRow<C>) => Effect.Effect<void, ShardDbError>;
  /**
   * `insert` unless a visible shard holds a copy with the row's id, live or
   * tombstoned, so a deterministic id neither overwrites later changes nor
   * revives a removed row. Returns whether it wrote.
   */
  readonly insertIfAbsent: (
    row: WriteRow<C>,
  ) => Effect.Effect<boolean, ShardDbError>;
  /**
   * `insertIfAbsent` for many rows with one read, one all-or-nothing write
   * and one rotation check; of rows sharing an id the first counts. Returns
   * the ids it wrote.
   */
  readonly insertAllIfAbsent: (
    rows: ReadonlyArray<WriteRow<C>>,
  ) => Effect.Effect<ReadonlySet<C["id"]>, ShardDbError>;
  /**
   * Records the removal of a row that has not arrived: writes the columns
   * given as a tombstone unless a visible shard holds a copy of the id, so a
   * later `insertIfAbsent` of the id is refused. Returns whether it wrote.
   */
  readonly removeIfAbsent: (
    row: { readonly id: C["id"] } & Patch<C>,
  ) => Effect.Effect<boolean, ShardDbError>;
  readonly update: (
    id: C["id"],
    patch: Patch<C>,
  ) => Effect.Effect<void, ShardDbError | RowNotFound>;
  readonly remove: (
    id: C["id"],
  ) => Effect.Effect<void, ShardDbError | RowNotFound>;
  /**
   * Starts the rotation check every write ends with, without waiting for
   * its usage read; a batch of raw store writes runs it once. A failed
   * pointer write is logged, never raised: the row is stored either way
   * and the next write repeats the check.
   */
  readonly maybeRotate: Effect.Effect<void>;
  /** Fires after any change to the repository's table or to its scope's visible shards. */
  readonly subscribe: (listener: () => void) => () => void;
}

export const tableRepository = <
  Scope extends LinkyScope,
  T extends TableOf<Scope>,
>(
  store: LinkyStore,
  scope: Scope,
  table: T,
): TableRepository<LinkyDbSchema[T]> => {
  const all = store.rows(scope, table);
  const maybeRotate = store.maybeRotate(scope).pipe(
    // The scope comes from the registry, so an unknown scope is a defect.
    Effect.catchTag("UnknownScope", (error) => Effect.die(error)),
    Effect.catchTag("ShardDbError", (error) =>
      Effect.logWarning(`shard rotation of ${scope} failed`, error),
    ),
    // Runs inline until its first async read: an in-memory port rotates before the write returns.
    Effect.forkDetach({ startImmediately: true }),
    Effect.asVoid,
  );
  const rotateAfter = <E>(write: Effect.Effect<void, E>) =>
    Effect.andThen(write, maybeRotate);
  const ifAbsent = (
    id: LinkyDbSchema[T]["id"],
    write: Effect.Effect<void, ShardDbError>,
  ) =>
    Effect.flatMap(store.copiesOf(scope, table, id), (copies) =>
      copies.length > 0
        ? Effect.succeed(false)
        : Effect.as(rotateAfter(write), true),
    );
  return {
    all,
    byId: (id) =>
      Effect.map(store.copiesOf(scope, table, id), ([newest]) =>
        newest === undefined || newest.isDeleted === 1 ? null : newest,
      ),
    insert: (row) =>
      rotateAfter(store.insert(scope, table, row, { revive: true })),
    insertIfAbsent: (row) => ifAbsent(row.id, store.insert(scope, table, row)),
    insertAllIfAbsent: (rows) =>
      Effect.gen(function* () {
        const copies = yield* store.copiesOfIds(
          scope,
          table,
          rows.map((row) => row.id),
        );
        const known = new Set(copies.map((copy) => copy.id));
        const written = new Set<LinkyDbSchema[T]["id"]>();
        const writes: Array<RowWrite<LinkyDbSchema[T]>> = [];
        for (const row of rows) {
          if (known.has(row.id) || written.has(row.id)) continue;
          written.add(row.id);
          writes.push({ kind: "insert", row });
        }
        if (writes.length > 0)
          yield* rotateAfter(store.write(scope, table, writes));
        return written;
      }),
    removeIfAbsent: (row) =>
      ifAbsent(row.id, store.insertRemoved(scope, table, row)),
    update: (id, patch) => rotateAfter(store.update(scope, table, id, patch)),
    remove: (id) => rotateAfter(store.remove(scope, table, id)),
    maybeRotate,
    subscribe: (listener) => store.subscribeTable(scope, table, listener),
  };
};
