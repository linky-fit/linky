import type { AppOwner, OwnerId, ShardOwner, Owner } from "@evolu/common";
import { createIdFromString } from "@evolu/common";
import { Clock, Duration, Effect, Schema, Semaphore } from "effect";
import { deriveShardOwner } from "./owner";
import {
  forgottenIndexes,
  visibleIndexes,
  type ScopeDefinition,
  type ScopeRegistry,
} from "./scope";
import type {
  Columns,
  CopiesWhereOptions,
  DbSchema,
  Mutation,
  Patch,
  Row,
  ShardDb,
  ShardDbError,
  SystemColumns,
  WriteRow,
} from "./ShardDb";
import { valueBytes } from "./ShardDb";

/** One synced row per scope in the app owner: which shard index is active. */
export type ShardPointerColumns = {
  readonly id: string;
  readonly scope: string;
  readonly index: number;
  readonly rotatedAtMs: number | null;
};

export type CoreSchema = DbSchema & {
  readonly shardPointer: ShardPointerColumns;
};

/** Every device upserts the same pointer row, so the pointer never duplicates. */
export const shardPointerId = (scope: string): string =>
  createIdFromString(`shardPointer/${scope}`);

export interface Shard {
  readonly index: number;
  readonly owner: Owner;
}

export type RotationOutcome =
  | { readonly rotated: true; readonly index: number }
  | {
      readonly rotated: false;
      readonly reason: "fixed" | "belowThreshold" | "cooldown";
    };

/** A scope whose active index moved, on this device or another. */
export interface ShardRotation<Scope extends string = string> {
  readonly scope: Scope;
  readonly index: number;
}

/** A scope whose pointer a repair moved up to the newest shard holding rows. */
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

/** One row of a `write` batch, written as `insert` or `update` would. */
export type RowWrite<C extends Columns> =
  | { readonly kind: "insert"; readonly row: WriteRow<C> }
  | {
      readonly kind: "merge";
      readonly row: WriteRow<C>;
      /** Patch the newest live copy, or skip it with null. A missing or deleted row is inserted live. */
      readonly patchOf: (current: Row<C>) => Patch<C> | null;
    }
  | {
      readonly kind: "update";
      readonly id: C["id"];
      readonly patch: Patch<C>;
    };

type TableOf<
  R extends ScopeRegistry,
  Scope extends keyof R,
> = R[Scope]["tables"][number];

export interface ShardStore<
  S extends CoreSchema,
  R extends ScopeRegistry<keyof S & string>,
> {
  readonly appOwner: AppOwner;
  /** The pointer's index, or a higher one this store wrote or read before. */
  readonly activeIndex: (scope: keyof R & string) => Effect.Effect<number>;
  readonly shardOwner: (scope: keyof R & string, index: number) => Owner;
  readonly visibleShards: (
    scope: keyof R & string,
  ) => Effect.Effect<ReadonlyArray<Shard>>;
  /** Live rows across the visible shards, one per id, the newest shard's copy. */
  readonly rows: <Scope extends keyof R & string, T extends TableOf<R, Scope>>(
    scope: Scope,
    table: T,
  ) => Effect.Effect<ReadonlyArray<Row<S[T]>>>;
  /**
   * Every copy of every row in the visible shards, tombstones and duplicate
   * ids included, highest shard first: for a repository whose domain has a
   * rule that beats "highest shard wins" (a spent proof anywhere is spent).
   */
  readonly copies: <
    Scope extends keyof R & string,
    T extends TableOf<R, Scope>,
  >(
    scope: Scope,
    table: T,
  ) => Effect.Effect<ReadonlyArray<Row<S[T]>>>;
  /** The copies of one row in the visible shards, tombstones included, highest shard first. */
  readonly copiesOf: <
    Scope extends keyof R & string,
    T extends TableOf<R, Scope>,
  >(
    scope: Scope,
    table: T,
    id: S[T]["id"],
  ) => Effect.Effect<ReadonlyArray<Row<S[T]>>>;
  /** `copiesOf` for several rows at once. */
  readonly copiesOfIds: <
    Scope extends keyof R & string,
    T extends TableOf<R, Scope>,
  >(
    scope: Scope,
    table: T,
    ids: ReadonlyArray<S[T]["id"]>,
  ) => Effect.Effect<ReadonlyArray<Row<S[T]>>>;
  /**
   * `copies` narrowed to the ids with a live copy (any copy with
   * `matchTombstones`) whose `column` holds one of `values`; every copy of
   * such an id comes back, tombstones included.
   */
  readonly copiesWhere: <
    Scope extends keyof R & string,
    T extends TableOf<R, Scope>,
  >(
    scope: Scope,
    table: T,
    column: keyof S[T] & string,
    values: ReadonlyArray<string>,
    options?: CopiesWhereOptions,
  ) => Effect.Effect<ReadonlyArray<Row<S[T]>>>;
  /**
   * Per value, the earliest created copy in the visible shards whose
   * `column` holds it, tombstones included, ties going to the lowest
   * `thenBy`; a value no copy holds is absent.
   */
  readonly oldestWhere: <
    Scope extends keyof R & string,
    T extends TableOf<R, Scope>,
  >(
    scope: Scope,
    table: T,
    column: keyof S[T] & string,
    values: ReadonlyArray<string>,
    thenBy: keyof S[T] & string,
  ) => Effect.Effect<ReadonlyArray<Row<S[T]>>>;
  /** `ShardDb.readHighest` over the visible shards of the scope. */
  readonly highest: <
    Scope extends keyof R & string,
    T extends TableOf<R, Scope>,
  >(
    scope: Scope,
    table: T,
    column: keyof S[T] & string,
  ) => Effect.Effect<ReadonlyMap<string, number>>;
  /**
   * Writes the row's columns into the active shard. A tombstone there stays
   * unless `revive` is set, so a row fetched again cannot undo a removal.
   */
  readonly insert: <
    Scope extends keyof R & string,
    T extends TableOf<R, Scope>,
  >(
    scope: Scope,
    table: T,
    row: WriteRow<S[T]>,
    options?: { readonly revive?: boolean },
  ) => Effect.Effect<void, ShardDbError>;
  /**
   * Writes the columns given into the active shard as a tombstone: the
   * removal of a row that has not arrived yet. Required columns may be absent.
   */
  readonly insertRemoved: <
    Scope extends keyof R & string,
    T extends TableOf<R, Scope>,
  >(
    scope: Scope,
    table: T,
    row: { readonly id: S[T]["id"] } & Patch<S[T]>,
  ) => Effect.Effect<void, ShardDbError>;
  /**
   * Copy-on-write: a row in the active shard is patched in place; a row in
   * an older shard is copied whole into the active shard and tombstoned
   * where it was. Old shards therefore stop growing once they retire.
   */
  readonly update: <
    Scope extends keyof R & string,
    T extends TableOf<R, Scope>,
  >(
    scope: Scope,
    table: T,
    id: S[T]["id"],
    patch: Patch<S[T]>,
  ) => Effect.Effect<void, ShardDbError | RowNotFound>;
  /**
   * `insert` and `update` for many rows of one table in one `mutate`, so
   * they land together or not at all. Writes apply in order, so an update
   * may follow the insert of its row; an update of an id with no live copy
   * is skipped. A `merge` must be the only write of its id in a batch.
   * Like the single writes it does not rotate: run `maybeRotate`
   * once after it.
   */
  readonly write: <Scope extends keyof R & string, T extends TableOf<R, Scope>>(
    scope: Scope,
    table: T,
    writes: ReadonlyArray<RowWrite<S[T]>>,
  ) => Effect.Effect<void, ShardDbError>;
  /** Tombstones the row where it lives; nothing is copied forward. */
  readonly remove: <
    Scope extends keyof R & string,
    T extends TableOf<R, Scope>,
  >(
    scope: Scope,
    table: T,
    id: S[T]["id"],
  ) => Effect.Effect<void, ShardDbError | RowNotFound>;
  /**
   * Copies rows from outside the scope's shards (a legacy lane, an older
   * app version's owner) into the active shard. Idempotent: a row already
   * present with the same or a newer `updatedAt` is skipped, and a row the
   * shards have tombstoned is not resurrected. Rows wait for hydration,
   * so they are compared with the account's copies, not a partial sync.
   * Each shard fills only up to the scope's rule, then rotates regardless
   * of the cooldown.
   */
  readonly ingest: <
    Scope extends keyof R & string,
    T extends TableOf<R, Scope>,
  >(
    scope: Scope,
    table: T,
    rows: ReadonlyArray<Row<S[T]>>,
  ) => Effect.Effect<{ readonly ingested: number }, ShardDbError>;
  /** Rows of one owner that is not part of the scope's shards. */
  readonly foreignRows: <T extends keyof S & string>(
    table: T,
    ownerId: OwnerId,
  ) => Effect.Effect<ReadonlyArray<Row<S[T]>>>;
  /** Moves the pointer to the next shard unconditionally. */
  readonly rotate: (
    scope: keyof R & string,
  ) => Effect.Effect<number, ShardDbError | UnknownScope>;
  /** Rotates when the scope's rule says so and the cooldown has passed or a burst limit is reached. */
  readonly maybeRotate: (
    scope: keyof R & string,
  ) => Effect.Effect<RotationOutcome, ShardDbError | UnknownScope>;
  /** The app owner plus every visible shard of every scope. */
  readonly syncOwners: () => Effect.Effect<ReadonlyArray<Owner>>;
  /** Refresh stored changes and immediately subscribe every visible owner for a full sync. */
  readonly prepareFullSync: () => Effect.Effect<ReadonlyArray<Owner>>;
  /** The owners required to finish a sync round before `hydrated` turns true. */
  readonly hydrationOwners: () => Effect.Effect<ReadonlyArray<Owner>>;
  /** The owner ids currently subscribed for sync. */
  readonly subscribedOwners: () => ReadonlyArray<OwnerId>;
  /** Uses the owners currently needed for sync and unuses the rest. */
  readonly reconcileSync: () => Effect.Effect<void>;
  /**
   * Whether the store is hydrated: the app owner, and after it every shard
   * its pointers make visible, finished a sync round with a relay, so reads
   * show the account's data. Once true it stays true for the store's life.
   */
  readonly hydrated: Effect.Effect<boolean>;
  /** Fires once, when the store becomes hydrated. */
  readonly subscribeHydration: (listener: () => void) => () => void;
  /**
   * Resolves once writes are no longer held: at hydration with
   * `holdWritesUntilHydrated`, at once without. Wait for it before an action
   * outside the store that only a write afterwards records.
   */
  readonly restored: Effect.Effect<void>;
  /**
   * Whether the scope is complete: the store is hydrated and every visible
   * shard of the scope finished a sync round, retired ones included. A shard
   * that becomes visible later makes it false again until that shard synced.
   */
  readonly complete: (scope: keyof R & string) => Effect.Effect<boolean>;
  /** Fires after `complete` of the scope changed. */
  readonly subscribeComplete: (
    scope: keyof R & string,
    listener: () => void,
  ) => () => void;
  /**
   * Once hydrated, moves each rotating scope's pointer up to the store's
   * active index and then while the shard above it holds rows, tombstones
   * included: a pointer written back to a lower index hides the shards above
   * it. Each probe waits for the relay to answer for that shard; offline it
   * waits. Never moves a pointer down.
   */
  readonly repairPointers: () => Effect.Effect<
    ReadonlyArray<PointerRepair<keyof R & string>>,
    ShardDbError
  >;
  /** Shards outside a forgettable scope's window: unsubscribed and deleted locally. */
  readonly forget: (
    scope?: keyof R & string,
  ) => Effect.Effect<ReadonlyArray<ForgottenShard>, ShardDbError>;
  /** Fires after any change to a table of the scope. */
  readonly subscribe: (
    scope: keyof R & string,
    listener: () => void,
  ) => () => void;
  /** Fires after any change to one table of the scope or to the scope's visible shards. */
  readonly subscribeTable: <
    Scope extends keyof R & string,
    T extends TableOf<R, Scope>,
  >(
    scope: Scope,
    table: T,
    listener: () => void,
  ) => () => void;
  /**
   * `subscribe`, except that the filtered table fires only on a change to
   * what `copiesWhere` with the filter returns.
   */
  readonly subscribeWhere: <
    Scope extends keyof R & string,
    T extends TableOf<R, Scope>,
  >(
    scope: Scope,
    filter: {
      readonly table: T;
      readonly column: keyof S[T] & string;
      readonly values: ReadonlyArray<string>;
    } & CopiesWhereOptions,
    listener: () => void,
  ) => () => void;
  /** Fires after any change to the pointers, local or synced. */
  readonly subscribePointers: (listener: () => void) => () => void;
  /**
   * Keeps the sync set in step with the pointers: a rotation on another
   * device arrives as a pointer change and subscribes the new shard here.
   * Reports every scope whose active index moved, local rotations included.
   */
  readonly followPointers: (
    onRotated: (rotation: ShardRotation<keyof R & string>) => void,
  ) => () => void;
}

/** Retention state is device-local and must never sync. */
export interface ShardRetention {
  readonly get: (scope: string) => number | undefined;
  readonly set: (scope: string, firstIndex: number) => void;
}

export interface BackgroundSubscribeBatch {
  readonly batchSize: number;
  readonly delayMs: number;
  readonly onBatchSubscribed?: (owners: ReadonlyArray<OwnerId>) => void;
}

/** Why the store reconciled which owners it syncs. */
export type ReconcileTrigger = "start" | "pointers" | "rotation" | "forget";

/**
 * What the store did and how long it took, for diagnostics; only a store
 * created with `onTrace` builds these.
 */
export type StoreTrace =
  | {
      readonly _tag: "ReconcileSync";
      readonly trigger: ReconcileTrigger;
      readonly hydrated: boolean;
      /** Whether it synced only the owners that block hydration. */
      readonly priorityOnly: boolean;
      readonly owners: number;
      readonly ms: number;
    }
  | {
      readonly _tag: "RowsRead";
      readonly scope: string;
      readonly table: string;
      /** Rows the database returned for the table, every shard included. */
      readonly sqlRows: number;
      /** One copy per id from the visible shards. */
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
      readonly owner: OwnerId;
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
      readonly owner: OwnerId;
      readonly ms: number;
    };

export interface ShardStoreOptions<
  S extends CoreSchema,
  R extends ScopeRegistry<keyof S & string>,
> {
  readonly db: ShardDb<S>;
  /** A stale copy must not clear a marker another device wrote in the destination shard. */
  readonly omitNullOnCopy?: (table: string, column: string) => boolean;
  readonly appOwner: AppOwner;
  readonly scopes: R;
  readonly retention?: ShardRetention;
  /**
   * Every row write waits until the store is hydrated, for a device that has
   * never seen the account's pointers: a write before them lands in shard 0.
   */
  readonly holdWritesUntilHydrated?: boolean;
  /**
   * When set, retired background shards added after hydration subscribe in
   * small timed batches instead of one burst, preventing single-threaded
   * Evolu queues from stalling the UI on accounts with dozens of shards.
   */
  readonly backgroundSubscribe?: BackgroundSubscribeBatch;
  /**
   * Scopes a store with `holdWritesUntilHydrated` asks for before the rest of
   * the account. Evolu answers reads behind the data it is storing, so rows
   * that arrive with the whole account are read only once most of it is stored.
   */
  readonly restoreFirst?: ReadonlyArray<keyof R & string>;
  /** Hears a `StoreTrace` for each reconciliation, table read, pointer repair step, held write and usage read. */
  readonly onTrace?: (trace: StoreTrace) => void;
}

const HYDRATION_NEWEST_SHARDS = 2;

/** How long a restore waits for a shard of `restoreFirst` before it asks for the rest anyway. */
const RESTORE_FIRST_STALL_MS = 5_000;

const SYSTEM_COLUMNS = new Set([
  "ownerId",
  "createdAt",
  "updatedAt",
  "isDeleted",
]);

/** The column-value bytes a copy adds to a shard's history, as `ownerUsage` counts them. */
const rowBytes = (row: Row<Columns>): number => {
  let total = 0;
  for (const column in row) {
    if (column !== "id" && !SYSTEM_COLUMNS.has(column))
      total += valueBytes(row[column]);
  }
  return total;
};

const isLive = (row: Pick<SystemColumns, "isDeleted">): boolean =>
  row.isDeleted !== 1;

/** One copy per id from the visible shards: the highest shard index wins. */
export const mergeShardRows = <C extends Columns>(
  rows: ReadonlyArray<Row<C>>,
  indexByOwner: ReadonlyMap<OwnerId, number>,
): ReadonlyArray<Row<C>> => {
  const newestRow = new Map<string, Row<C>>();
  const newestIndex = new Map<string, number>();
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!;
    const index = indexByOwner.get(row.ownerId);
    if (index === undefined) continue;
    const currentIndex = newestIndex.get(row.id);
    if (currentIndex === undefined || index > currentIndex) {
      newestRow.set(row.id, row);
      newestIndex.set(row.id, index);
    }
  }
  return [...newestRow.values()];
};

export const createShardStore = <
  S extends CoreSchema,
  R extends ScopeRegistry<keyof S & string>,
>(
  options: ShardStoreOptions<S, R>,
): ShardStore<S, R> => {
  const { db, appOwner, scopes, onTrace } = options;
  /** Runs `effect`, then hands its result and duration to `trace` when tracing. */
  const traced = <A, E, Req>(
    effect: Effect.Effect<A, E, Req>,
    trace: (result: A, ms: number) => StoreTrace,
  ): Effect.Effect<A, E, Req> =>
    onTrace === undefined
      ? effect
      : Effect.map(Effect.timed(effect), ([took, result]) => {
          onTrace(trace(result, Math.round(Duration.toMillis(took))));
          return result;
        });
  const retainedFrom = new Map<string, number>();
  const persistedRetention = new Map<string, number>();
  const initialized = new Set<string>();
  const pointerListeners = new Set<() => void>();
  const scopeVisibilityListeners = new Map<string, Set<() => void>>();
  const notifyVisibility = (onlyScopes?: Iterable<string>): void => {
    for (const listener of [...pointerListeners]) listener();
    if (onlyScopes === undefined) {
      for (const listeners of scopeVisibilityListeners.values()) {
        for (const listener of [...listeners]) listener();
      }
      return;
    }
    for (const scope of onlyScopes) {
      const listeners = scopeVisibilityListeners.get(scope);
      if (listeners === undefined) continue;
      for (const listener of [...listeners]) listener();
    }
  };
  const addScopeVisibilityListener = (
    scope: string,
    listener: () => void,
  ): (() => void) => {
    if (definition(scope).owner === "app") return () => {};
    let listeners = scopeVisibilityListeners.get(scope);
    if (listeners === undefined) {
      listeners = new Set();
      scopeVisibilityListeners.set(scope, listeners);
    }
    const notify = () => listener();
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
    };
  };
  const appShards: ReadonlyArray<Shard> = [{ index: 0, owner: appOwner }];
  const retain = (scope: string, first: number) => {
    // Another tab may have forgotten shards and advanced retention in storage; never move it back down.
    const saved = options.retention?.get(scope);
    const effective = saved === undefined ? first : Math.max(first, saved);
    retainedFrom.set(scope, effective);
    if (persistedRetention.get(scope) === effective) return;
    persistedRetention.set(scope, effective);
    if (saved !== effective) options.retention?.set(scope, effective);
  };
  // The highest index this store wrote or read per scope: it never writes below, whatever the pointer reads.
  const activeFloor = new Map<string, number>();
  const rotatedLocallyAtMs = new Map<string, number>();
  const shardOwners = new Map<string, ShardOwner>();
  const shardLocationById = new Map<
    OwnerId,
    { readonly scope: string; readonly index: number }
  >();
  const ownersById = new Map<OwnerId, Owner>([[appOwner.id, appOwner]]);
  const usedOwners = new Map<OwnerId, () => void>();

  const definition = (scope: string): ScopeDefinition<keyof S & string> => {
    const found = scopes[scope];
    if (found === undefined) throw new UnknownScope({ scope });
    return found;
  };

  const derivedShardOwner = (scope: string, index: number): ShardOwner => {
    const key = `${scope}/${index}`;
    const cached = shardOwners.get(key);
    if (cached !== undefined) return cached;
    const derived = deriveShardOwner(appOwner, [scope, index]);
    shardOwners.set(key, derived);
    shardLocationById.set(derived.id, { scope, index });
    ownersById.set(derived.id, derived);
    return derived;
  };

  const shardOwner = (scope: string, index: number): Owner =>
    definition(scope).owner === "app"
      ? appOwner
      : derivedShardOwner(scope, index);

  const syncSavedRetention = (scope: string): number | undefined => {
    const saved = options.retention?.get(scope);
    if (saved === undefined) return undefined;
    const current = retainedFrom.get(scope);
    if (current === undefined || saved > current)
      retainedFrom.set(scope, saved);
    return saved;
  };

  // Sync cross-tab owner deletions: Evolu only emits `onOwnerDeleted` once a
  // shard's local data is deleted, and `retention` only stores confirmed
  // deletions, so advancing past either never hides a surviving shard.
  db.onOwnerDeleted?.((ownerId) => {
    usedOwners.delete(ownerId);
    pendingBackgroundOwners.delete(ownerId);
    const affectedScopes = new Set<string>();
    const location = shardLocationById.get(ownerId);
    if (location !== undefined) {
      affectedScopes.add(location.scope);
      const policy = definition(location.scope);
      if (policy.owner === "shard" && policy.forget !== "never") {
        const current = retainedFrom.get(location.scope);
        const next = location.index + 1;
        if (current === undefined || next > current) {
          retainedFrom.set(location.scope, next);
          initialized.add(location.scope);
        }
      }
    }
    for (const scope of Object.keys(scopes)) {
      const policy = definition(scope);
      if (policy.owner !== "shard" || policy.forget === "never") continue;
      const before = retainedFrom.get(scope);
      if (syncSavedRetention(scope) !== undefined) {
        initialized.add(scope);
        if (retainedFrom.get(scope) !== before) affectedScopes.add(scope);
      }
    }
    notifyVisibility(affectedScopes.size > 0 ? affectedScopes : undefined);
  });

  // Every row the store writes was read from a shard it derived the owner of.
  const ownerOf = (ownerId: OwnerId): Owner => {
    const owner = ownersById.get(ownerId);
    if (owner === undefined) throw new Error(`Unknown owner ${ownerId}`);
    return owner;
  };

  const scopeNames = Object.keys(scopes).filter(
    (scope): scope is keyof R & string => scope in scopes,
  );

  let bootActive: Map<string, number> | null = null;
  let syncActive = false;

  // The one pointer subscription; every reader takes the rows loaded since its last change.
  let pointerVersion = 0;
  let loadedPointers: {
    readonly rows: ReadonlyArray<Row<S["shardPointer"]>>;
    readonly version: number;
    readonly appOwnerSynced: boolean;
  } | null = null;
  db.subscribe("shardPointer", () => {
    pointerVersion += 1;
    notifyVisibility();
  });

  const raiseFloor = (scope: string, index: number): void => {
    activeFloor.set(scope, Math.max(activeFloor.get(scope) ?? 0, index));
  };

  /**
   * Loads again after a pointer change, and once the app owner's first round
   * brought its pointers; a load the table changed under is retried, so no
   * reader gets rows older than a change the store heard of.
   */
  const readPointers: Effect.Effect<ReadonlyArray<Row<S["shardPointer"]>>> =
    Effect.suspend(() => {
      const appOwnerSynced = db.isOwnerSynced(appOwner.id);
      const loaded = loadedPointers;
      if (
        loaded !== null &&
        loaded.version === pointerVersion &&
        (loaded.appOwnerSynced || !appOwnerSynced)
      )
        return Effect.succeed(loaded.rows);
      const version = pointerVersion;
      return Effect.flatMap(db.readTable("shardPointer"), (rows) => {
        if (version !== pointerVersion) return readPointers;
        loadedPointers = { rows, version, appOwnerSynced };
        for (const scope of scopeNames)
          raiseFloor(scope, syncedIndexFrom(rows, scope));
        return Effect.succeed(rows);
      });
    });

  const pointerFrom = (
    pointers: ReadonlyArray<Row<S["shardPointer"]>>,
    scope: string,
  ) =>
    pointers.find(
      (row) =>
        row.ownerId === appOwner.id && row.scope === scope && isLive(row),
    );

  const readPointer = (scope: string) =>
    Effect.map(readPointers, (pointers) => pointerFrom(pointers, scope));

  const syncedIndexFrom = (
    pointers: ReadonlyArray<Row<S["shardPointer"]>>,
    scope: string,
  ): number => pointerFrom(pointers, scope)?.index ?? 0;

  const activeIndexFrom = (
    pointers: ReadonlyArray<Row<S["shardPointer"]>>,
    scope: string,
  ): number =>
    Math.max(syncedIndexFrom(pointers, scope), activeFloor.get(scope) ?? 0);

  // Capture each scope's local active shard before the app owner syncs so a
  // returning device blocks hydration only on its newest shards plus any
  // rotations that happened while it was offline.
  const captureBootActive = (
    pointers: ReadonlyArray<Row<S["shardPointer"]>>,
  ): void => {
    if (bootActive !== null) return;
    bootActive = new Map();
    if (options.holdWritesUntilHydrated || db.isOwnerSynced(appOwner.id))
      return;
    for (const scope of Object.keys(scopes)) {
      const pointer = pointerFrom(pointers, scope);
      if (pointer?.index !== undefined && pointer.index !== null)
        bootActive.set(scope, pointer.index);
    }
  };

  const activeIndex = (scope: string): Effect.Effect<number> =>
    Effect.map(readPointers, (pointers) => activeIndexFrom(pointers, scope));

  const shardWindowCache = new Map<
    string,
    { readonly key: string; readonly shards: ReadonlyArray<Shard> }
  >();

  const buildShardWindow = (
    scope: string,
    first: number,
    active: number,
  ): ReadonlyArray<Shard> => {
    const key = `${first}:${active}`;
    const cached = shardWindowCache.get(scope);
    if (cached !== undefined && cached.key === key) return cached.shards;
    const shards = Array.from({ length: active - first + 1 }, (_, offset) => {
      const index = first + offset;
      return { index, owner: shardOwner(scope, index) };
    });
    shardWindowCache.set(scope, { key, shards });
    return shards;
  };

  const visibleShardsWith = (
    scope: string,
    active: number,
  ): Effect.Effect<ReadonlyArray<Shard>> =>
    Effect.gen(function* () {
      const policy = definition(scope);
      if (policy.owner === "app") return appShards;
      const window = visibleIndexes(policy, active);
      if (policy.forget === "never")
        return buildShardWindow(scope, window[0] ?? 0, active);
      if (!initialized.has(scope)) {
        const saved = options.retention?.get(scope);
        if (saved !== undefined) {
          initialized.add(scope);
        } else {
          const localRows = yield* Effect.forEach(
            policy.tables,
            (table) => db.readTable(table),
            { concurrency: "unbounded" },
          );
          if (!initialized.has(scope)) {
            initialized.add(scope);
            if (options.retention?.get(scope) === undefined) {
              const localOwners = new Set(
                localRows.flat().map((row) => row.ownerId),
              );
              for (let index = 0; index <= active; index += 1) {
                if (localOwners.has(shardOwner(scope, index).id)) {
                  retain(scope, index);
                  break;
                }
              }
            }
          }
        }
      }
      syncSavedRetention(scope);
      const first = Math.min(retainedFrom.get(scope) ?? active, window[0] ?? 0);

      return buildShardWindow(scope, first, active);
    });

  const visibleShards = (scope: string): Effect.Effect<ReadonlyArray<Shard>> =>
    Effect.flatMap(activeIndex(scope), (active) =>
      visibleShardsWith(scope, active),
    );

  const retainForShards = (
    scope: string,
    shards: ReadonlyArray<Shard>,
  ): void => {
    const policy = definition(scope);
    if (policy.owner === "shard" && policy.forget !== "never")
      retain(scope, shards[0]?.index ?? 0);
  };

  const activeOwnerOf = (scope: string, shards: ReadonlyArray<Shard>): Owner =>
    shards[shards.length - 1]?.owner ?? shardOwner(scope, 0);

  const retainBeforeWrite = (scope: string) =>
    Effect.map(visibleShards(scope), (shards) => {
      retainForShards(scope, shards);
    });

  const shardKey = (shards: ReadonlyArray<Shard>): string => {
    const first = shards[0]?.index ?? -1;
    const last = shards[shards.length - 1]?.index ?? -1;
    return `${first}:${last}:${shards.length}`;
  };

  const indexByOwner = (shards: ReadonlyArray<Shard>): Map<OwnerId, number> => {
    const map = new Map<OwnerId, number>();
    for (let i = 0; i < shards.length; i += 1) {
      const shard = shards[i]!;
      map.set(shard.owner.id, shard.index);
    }
    return map;
  };

  const shardCopies = <T extends keyof S & string>(scope: string, table: T) =>
    Effect.map(
      Effect.all([visibleShards(scope), db.readTable(table)]),
      ([shards, all]) => ({
        shards,
        copies: mergeShardRows(all, indexByOwner(shards)),
      }),
    );

  const liveRowsMemo: {
    [T in keyof S & string]?: {
      readonly scope: string;
      readonly all: ReadonlyArray<Row<S[T]>>;
      readonly shardsKey: string;
      readonly live: ReadonlyArray<Row<S[T]>>;
      readonly mergedCount: number;
    };
  } = {};

  const rows = <T extends keyof S & string>(scope: string, table: T) => {
    const mergeLive = (
      shards: ReadonlyArray<Shard>,
      all: ReadonlyArray<Row<S[T]>>,
    ): { readonly live: ReadonlyArray<Row<S[T]>>; readonly merged: number } => {
      const key = shardKey(shards);
      const cached = liveRowsMemo[table];
      if (
        cached !== undefined &&
        cached.scope === scope &&
        cached.all === all &&
        cached.shardsKey === key
      ) {
        return {
          live: cached.live,
          merged: cached.mergedCount,
        };
      }
      let live: Row<S[T]>[];
      let mergedCount: number;
      if (shards.length === 1) {
        const onlyOwnerId = shards[0]!.owner.id;
        live = [];
        mergedCount = 0;
        for (let i = 0; i < all.length; i += 1) {
          const row = all[i]!;
          if (row.ownerId !== onlyOwnerId) continue;
          mergedCount += 1;
          if (isLive(row)) live.push(row);
        }
      } else {
        const merged = mergeShardRows(all, indexByOwner(shards));
        mergedCount = merged.length;
        live = [];
        for (let i = 0; i < merged.length; i += 1) {
          const row = merged[i]!;
          if (isLive(row)) live.push(row);
        }
      }
      liveRowsMemo[table] = {
        scope,
        all,
        shardsKey: key,
        live,
        mergedCount,
      };
      return { live, merged: mergedCount };
    };
    return onTrace === undefined
      ? Effect.map(
          Effect.all([visibleShards(scope), db.readTable(table)]),
          ([shards, all]) => mergeLive(shards, all).live,
        )
      : Effect.map(
          Effect.timed(Effect.all([visibleShards(scope), db.readTable(table)])),
          ([took, [shards, all]]) => {
            const mergeStart = performance.now();
            const { live: result, merged } = mergeLive(shards, all);
            onTrace({
              _tag: "RowsRead",
              scope,
              table,
              sqlRows: all.length,
              merged,
              live: result.length,
              mergeMs: Math.round(performance.now() - mergeStart),
              ms: Math.round(
                Duration.toMillis(took) + performance.now() - mergeStart,
              ),
            });
            return result;
          },
        );
  };

  const visibleNewestFirst = <C extends Columns>(
    shards: ReadonlyArray<Shard>,
    all: ReadonlyArray<Row<C>>,
  ): ReadonlyArray<Row<C>> => {
    const index = indexByOwner(shards);
    return all
      .filter((row) => index.has(row.ownerId))
      .sort(
        (a, b) => (index.get(b.ownerId) ?? 0) - (index.get(a.ownerId) ?? 0),
      );
  };

  const copies = <T extends keyof S & string>(scope: string, table: T) =>
    Effect.map(
      Effect.all([visibleShards(scope), db.readTable(table)]),
      ([shards, all]) => visibleNewestFirst(shards, all),
    );

  const copiesOfIds = <T extends keyof S & string>(
    scope: string,
    table: T,
    ids: ReadonlyArray<string>,
  ) =>
    Effect.map(
      Effect.all([visibleShards(scope), db.readCopies(table, ids)]),
      ([shards, all]) => visibleNewestFirst(shards, all),
    );

  const copiesOf = <T extends keyof S & string>(
    scope: string,
    table: T,
    id: string,
  ) => copiesOfIds(scope, table, [id]);

  const copiesWhere = <T extends keyof S & string>(
    scope: string,
    table: T,
    column: keyof S[T] & string,
    values: ReadonlyArray<string>,
    options?: CopiesWhereOptions,
  ) =>
    Effect.map(
      Effect.all([
        visibleShards(scope),
        db.readCopiesWhere(table, column, values, options),
      ]),
      ([shards, all]) => visibleNewestFirst(shards, all),
    );

  const oldestWhere = <T extends keyof S & string>(
    scope: string,
    table: T,
    column: keyof S[T] & string,
    values: ReadonlyArray<string>,
    thenBy: keyof S[T] & string,
  ) =>
    Effect.flatMap(visibleShards(scope), (shards) =>
      db.readOldest(
        table,
        column,
        values,
        shards.map((shard) => shard.owner.id),
        thenBy,
      ),
    );

  const highest = <T extends keyof S & string>(
    scope: string,
    table: T,
    column: keyof S[T] & string,
  ) =>
    Effect.flatMap(visibleShards(scope), (shards) =>
      db.readHighest(
        table,
        column,
        shards.map((shard) => shard.owner.id),
      ),
    );

  const activeOwner = (scope: string): Effect.Effect<Owner> =>
    Effect.map(activeIndex(scope), (index) => shardOwner(scope, index));

  const reviving = (row: Mutation["row"]): Mutation["row"] => ({
    ...row,
    isDeleted: false,
  });

  const upsertInto = (
    table: string,
    owner: Owner,
    row: Mutation["row"],
  ): Effect.Effect<void, ShardDbError> =>
    db.mutate([{ kind: "upsert", table, owner, row }]);

  /** The row without Evolu's system columns: what a copy into another shard writes. */
  const columnsOf = (table: string, row: Row<Columns>): Columns => {
    const out: Record<string, unknown> & { id: string } = { id: row.id };
    for (const column in row) {
      if (SYSTEM_COLUMNS.has(column)) continue;
      if (row[column] === null && options.omitNullOnCopy?.(table, column))
        continue;
      out[column] = row[column];
    }
    return out;
  };

  const upsertRows = (
    table: string,
    owner: Owner,
    rows: ReadonlyArray<Row<Columns>>,
  ): Effect.Effect<void, ShardDbError> =>
    rows.length === 0
      ? Effect.void
      : db.mutate(
          rows.map((row) => ({
            kind: "upsert",
            table,
            owner,
            row: columnsOf(table, row),
          })),
        );

  /**
   * Copy-on-write of `patch` onto `current`, the row's newest live copy; the
   * whole patch, so its columns win together, or nothing when the copy
   * already holds every value.
   */
  const patchMutations = (
    table: string,
    current: Row<Columns>,
    active: Owner,
    patch: Readonly<Record<string, unknown>>,
  ): ReadonlyArray<Mutation> => {
    const id = current.id;
    let changed = false;
    for (const column in patch) {
      if (current[column] !== patch[column]) {
        changed = true;
        break;
      }
    }
    if (!changed) return [];
    if (current.ownerId === active.id)
      return [{ kind: "update", table, owner: active, row: { ...patch, id } }];
    return [
      {
        kind: "upsert",
        table,
        owner: active,
        row: { ...columnsOf(table, current), ...patch, id },
      },
      {
        kind: "update",
        table,
        owner: ownerOf(current.ownerId),
        row: { id, isDeleted: true },
      },
    ];
  };

  const update = <T extends keyof S & string>(
    scope: string,
    table: T,
    id: string,
    patch: Readonly<Record<string, unknown>>,
  ): Effect.Effect<void, ShardDbError | RowNotFound> =>
    Effect.gen(function* () {
      yield* beforeWrite;
      // Shards after the copies, so a rotation during the read moves the write to the new shard.
      const all = yield* db.readCopies(table, [id]);
      const shards = yield* visibleShards(scope);
      const [current] = visibleNewestFirst(shards, all);
      if (current === undefined || !isLive(current))
        return yield* Effect.fail(new RowNotFound({ scope, table, id }));
      retainForShards(scope, shards);
      const active = activeOwnerOf(scope, shards);
      const mutations = patchMutations(table, current, active, patch);
      if (mutations.length > 0) yield* db.mutate(mutations);
    });

  const write = <T extends keyof S & string>(
    scope: string,
    table: T,
    writes: ReadonlyArray<RowWrite<S[T]>>,
  ): Effect.Effect<void, ShardDbError> =>
    Effect.gen(function* () {
      if (writes.length === 0) return;
      yield* beforeWrite;
      const updatedIds = writes.flatMap((entry) =>
        entry.kind === "insert"
          ? []
          : [entry.kind === "merge" ? entry.row.id : entry.id],
      );
      const all =
        updatedIds.length > 0 ? yield* db.readCopies(table, updatedIds) : [];
      const shards = yield* visibleShards(scope);
      const newest = new Map<string, Row<S[T]>>();
      for (const copy of visibleNewestFirst(shards, all))
        if (!newest.has(copy.id)) newest.set(copy.id, copy);
      retainForShards(scope, shards);
      const active = activeOwnerOf(scope, shards);
      const writtenHere = new Set<string>();
      const mutations: Mutation[] = [];
      for (const entry of writes) {
        if (entry.kind !== "update") {
          if (entry.kind === "merge") {
            const current = newest.get(entry.row.id);
            if (current && isLive(current)) {
              const patch = entry.patchOf(current);
              if (patch !== null)
                mutations.push(
                  ...patchMutations(table, current, active, patch),
                );
              continue;
            }
          }
          mutations.push({
            kind: "upsert",
            table,
            owner: active,
            row: entry.kind === "merge" ? reviving(entry.row) : entry.row,
          });
          writtenHere.add(entry.row.id);
          continue;
        }
        const current = newest.get(entry.id);
        if (writtenHere.has(entry.id)) {
          mutations.push({
            kind: "update",
            table,
            owner: active,
            row: { ...entry.patch, id: entry.id },
          });
        } else if (current !== undefined && isLive(current)) {
          const patched = patchMutations(table, current, active, entry.patch);
          mutations.push(...patched);
          if (patched.length > 0) writtenHere.add(entry.id);
        }
      }
      if (mutations.length > 0) yield* db.mutate(mutations);
    });

  const remove = <T extends keyof S & string>(
    scope: string,
    table: T,
    id: string,
  ): Effect.Effect<void, ShardDbError | RowNotFound> =>
    Effect.gen(function* () {
      yield* beforeWrite;
      const [current] = yield* copiesOf(scope, table, id);
      if (current === undefined)
        return yield* Effect.fail(new RowNotFound({ scope, table, id }));
      if (!isLive(current)) return;
      yield* db.mutate([
        {
          kind: "update",
          table,
          owner: ownerOf(current.ownerId),
          row: { id, isDeleted: true },
        },
      ]);
    });

  const ingest = <T extends keyof S & string>(
    scope: string,
    table: T,
    incoming: ReadonlyArray<Row<S[T]>>,
  ): Effect.Effect<{ readonly ingested: number }, ShardDbError> =>
    Effect.gen(function* () {
      if (incoming.length === 0) return { ingested: 0 };
      yield* whenHydrated;
      for (const shard of yield* visibleShards(scope))
        yield* whenOwnerSynced(shard.owner.id);
      const { copies } = yield* shardCopies(scope, table);
      const known = new Map(copies.map((row) => [row.id, row]));
      const active = yield* activeOwner(scope);
      const fresh = incoming.filter((row) => {
        if (!isLive(row)) return false;
        const existing = known.get(row.id);
        return (
          existing === undefined ||
          (isLive(existing) && existing.updatedAt < row.updatedAt)
        );
      });
      if (fresh.length === 0) return { ingested: 0 };
      yield* retainBeforeWrite(scope);
      const scopeDefinition = definition(scope);
      const rule =
        scopeDefinition.owner === "shard" ? scopeDefinition.rotation : null;
      if (rule === null) {
        yield* upsertRows(table, active, fresh);
        return { ingested: fresh.length };
      }
      // A legacy history can hold many shards' worth of rows, so it fills each
      // shard up to the rule and rotates past the cooldown, a bulk copy being
      // no concurrent rotation.
      let owner = active;
      let { mutations, bytes } = yield* db.ownerUsage(owner.id);
      let chunk: Array<Row<S[T]>> = [];
      for (const row of fresh) {
        const size = rowBytes(row);
        while (
          mutations > 0 &&
          (mutations + 1 > rule.maxMutations || bytes + size > rule.maxBytes)
        ) {
          yield* upsertRows(table, owner, chunk);
          chunk = [];
          const next = yield* rotate(scope).pipe(
            // `definition` above already resolved the scope.
            Effect.catchTag("UnknownScope", (error) => Effect.die(error)),
          );
          owner = shardOwner(scope, next);
          ({ mutations, bytes } = yield* db.ownerUsage(owner.id));
        }
        chunk.push(row);
        mutations += 1;
        bytes += size;
      }
      yield* upsertRows(table, owner, chunk);
      return { ingested: fresh.length };
    });

  const writePointer = (
    scope: string,
    index: number,
    nowMs: number,
  ): Effect.Effect<void, ShardDbError> =>
    upsertInto("shardPointer", appOwner, {
      id: shardPointerId(scope),
      scope,
      index,
      rotatedAtMs: nowMs,
    });

  const visibleShardsByScope = (): Effect.Effect<
    ReadonlyArray<readonly [string, ReadonlyArray<Shard>]>
  > =>
    Effect.flatMap(readPointers, (pointers) => {
      captureBootActive(pointers);
      return Effect.forEach(
        Object.keys(scopes),
        (scope) =>
          Effect.map(
            visibleShardsWith(scope, activeIndexFrom(pointers, scope)),
            (shards) => [scope, shards] as const,
          ),
        { concurrency: "unbounded" },
      );
    });

  // Revalidate against persisted retention synchronously after all async reads
  // finish, so a sibling-tab forget that landed mid-pass cannot be re-subscribed.
  const currentSyncOwners = (
    perScope: ReadonlyArray<readonly [string, ReadonlyArray<Shard>]>,
  ): ReadonlyArray<Owner> => {
    const byId = new Map<OwnerId, Owner>([[appOwner.id, appOwner]]);
    for (const [scope, shards] of perScope) {
      const policy = definition(scope);
      let first = 0;
      if (policy.owner === "shard" && policy.forget !== "never") {
        syncSavedRetention(scope);
        const active = shards[shards.length - 1]?.index ?? 0;
        first = Math.min(
          retainedFrom.get(scope) ?? active,
          visibleIndexes(policy, active)[0] ?? 0,
        );
      }
      for (const shard of shards)
        if (shard.index >= first) byId.set(shard.owner.id, shard.owner);
    }
    return [...byId.values()];
  };

  // On a returning device whose local DB already holds retired shards, only the
  // app owner, non-rotating scopes, the newest shards of each rotating scope
  // and any shards created while offline block hydration. Restored and fresh
  // devices still wait for every visible shard.
  const blockingOwners = (
    perScope: ReadonlyArray<readonly [string, ReadonlyArray<Shard>]>,
  ): ReadonlyArray<Owner> => {
    if (options.holdWritesUntilHydrated) return currentSyncOwners(perScope);
    const byId = new Map<OwnerId, Owner>([[appOwner.id, appOwner]]);
    for (const [scope, shards] of perScope) {
      const policy = definition(scope);
      const active = shards[shards.length - 1]?.index ?? 0;
      let first = 0;
      if (policy.owner === "shard" && policy.forget !== "never") {
        syncSavedRetention(scope);
        first = Math.min(
          retainedFrom.get(scope) ?? active,
          visibleIndexes(policy, active)[0] ?? 0,
        );
      }
      if (policy.owner === "shard" && policy.rotation !== null) {
        const prevActive = bootActive?.get(scope) ?? 0;
        const newestWindowStart = Math.max(
          0,
          active - (HYDRATION_NEWEST_SHARDS - 1),
        );
        first = Math.max(first, Math.min(newestWindowStart, prevActive));
      }
      for (const shard of shards)
        if (shard.index >= first) byId.set(shard.owner.id, shard.owner);
    }
    return [...byId.values()];
  };

  const syncOwners = (): Effect.Effect<ReadonlyArray<Owner>> =>
    Effect.map(visibleShardsByScope(), currentSyncOwners);

  const hydrationOwners = (): Effect.Effect<ReadonlyArray<Owner>> =>
    Effect.map(visibleShardsByScope(), blockingOwners);

  const subscribedOwners = (): ReadonlyArray<OwnerId> => [...usedOwners.keys()];

  const pendingBackgroundOwners = new Map<OwnerId, Owner>();
  let backgroundTimer: ReturnType<typeof setTimeout> | null = null;
  const clearBackgroundTimer = () => {
    if (backgroundTimer !== null) {
      clearTimeout(backgroundTimer);
      backgroundTimer = null;
    }
  };
  const drainBackgroundOwners = () => {
    backgroundTimer = null;
    const batch = options.backgroundSubscribe;
    if (batch === undefined || pendingBackgroundOwners.size === 0) return;
    let added = 0;
    for (const [id, owner] of pendingBackgroundOwners) {
      pendingBackgroundOwners.delete(id);
      if (usedOwners.has(id)) continue;
      usedOwners.set(id, db.useOwner(owner));
      added += 1;
      if (added >= batch.batchSize) break;
    }
    if (pendingBackgroundOwners.size > 0) {
      backgroundTimer = setTimeout(drainBackgroundOwners, batch.delayMs);
    } else if (added > 0) {
      batch.onBatchSubscribed?.(subscribedOwners());
    }
  };

  const applyUsedOwners = (
    wanted: ReadonlyArray<Owner>,
    immediate: ReadonlyArray<Owner>,
  ): void => {
    const wantedIds = new Set(wanted.map((owner) => owner.id));
    const immediateIds = new Set(immediate.map((owner) => owner.id));
    const batch = options.backgroundSubscribe;
    for (const id of [...pendingBackgroundOwners.keys()])
      if (!wantedIds.has(id)) pendingBackgroundOwners.delete(id);
    for (const owner of wanted) {
      if (usedOwners.has(owner.id)) continue;
      if (batch !== undefined && !immediateIds.has(owner.id)) {
        pendingBackgroundOwners.set(owner.id, owner);
        continue;
      }
      pendingBackgroundOwners.delete(owner.id);
      usedOwners.set(owner.id, db.useOwner(owner));
    }
    for (const [id, unuse] of usedOwners)
      if (!wantedIds.has(id)) {
        unuse();
        usedOwners.delete(id);
      }
    if (pendingBackgroundOwners.size === 0) clearBackgroundTimer();
    else if (batch !== undefined && backgroundTimer === null)
      backgroundTimer = setTimeout(drainBackgroundOwners, batch.delayMs);
  };

  /** Set while a restore has not asked for the rest of the account yet. */
  let restoreFirst = options.holdWritesUntilHydrated
    ? options.restoreFirst
    : undefined;
  let restoreFirstTimer: ReturnType<typeof setTimeout> | undefined;

  const firstOwners = (
    perScope: ReadonlyArray<readonly [string, ReadonlyArray<Shard>]>,
    first: ReadonlyArray<string>,
  ) => currentSyncOwners(perScope.filter(([scope]) => first.includes(scope)));

  const askForRestOnStall = (): void => {
    clearTimeout(restoreFirstTimer);
    if (restoreFirst === undefined) return;
    restoreFirstTimer = setTimeout(() => {
      restoreFirst = undefined;
      void Effect.runPromise(reconcile("start"));
    }, RESTORE_FIRST_STALL_MS);
  };

  let isHydrated = false;
  const hydrationListeners = new Set<() => void>();
  let watchingHydration = false;

  const reconcile = (trigger: ReconcileTrigger): Effect.Effect<void> =>
    traced(
      Effect.map(visibleShardsByScope(), (perScope) => {
        syncActive = true;
        const priority = blockingOwners(perScope);
        if (
          isHydrated ||
          priority.every((owner) => db.isOwnerSynced(owner.id))
        ) {
          applyUsedOwners(currentSyncOwners(perScope), priority);
          return false;
        }
        const wanted = restoreFirst
          ? firstOwners(perScope, restoreFirst)
          : priority;
        applyUsedOwners(wanted, wanted);
        watchHydration();
        return true;
      }),
      (priorityOnly, ms) => ({
        _tag: "ReconcileSync",
        trigger,
        hydrated: isHydrated,
        priorityOnly,
        owners: usedOwners.size,
        ms,
      }),
    ).pipe(Effect.asVoid);

  const reconcileSync = (): Effect.Effect<void> => reconcile("start");

  // Retention waits for hydration: before it, a fresh device's windows are provisional.
  const checkHydration: Effect.Effect<boolean> = Effect.gen(function* () {
    if (isHydrated) return true;
    if (!db.isOwnerSynced(appOwner.id)) return false;
    const perScope = yield* visibleShardsByScope();
    const required = blockingOwners(perScope);
    if (
      restoreFirst &&
      firstOwners(perScope, restoreFirst).every((owner) =>
        db.isOwnerSynced(owner.id),
      )
    ) {
      restoreFirst = undefined;
      if (syncActive) applyUsedOwners(required, required);
    }
    if (!required.every((owner) => db.isOwnerSynced(owner.id))) return false;
    if (isHydrated) return true;
    isHydrated = true;
    for (const [scope, shards] of perScope) {
      const policy = definition(scope);
      if (policy.owner === "shard" && policy.forget !== "never")
        retain(scope, shards[0]?.index ?? 0);
    }
    for (const listener of hydrationListeners) listener();
    hydrationListeners.clear();
    if (syncActive) applyUsedOwners(currentSyncOwners(perScope), required);
    return true;
  });

  const watchHydration = (): void => {
    if (watchingHydration) return;
    watchingHydration = true;
    askForRestOnStall();
    // Checks run one after another, like `followPointers`.
    let queue = Promise.resolve();
    const stop = db.subscribeOwnerSync(() => {
      askForRestOnStall();
      queue = queue.then(() =>
        Effect.runPromise(checkHydration).then((done) => {
          if (done) stop();
        }),
      );
    });
  };

  const subscribeHydration = (listener: () => void): (() => void) => {
    if (isHydrated) return () => {};
    hydrationListeners.add(listener);
    watchHydration();
    void Effect.runPromise(checkHydration);
    return () => {
      hydrationListeners.delete(listener);
    };
  };

  const complete = (scope: string): Effect.Effect<boolean> =>
    Effect.gen(function* () {
      if (!(yield* checkHydration)) return false;
      const shards = yield* visibleShards(scope);
      return shards.every((shard) => db.isOwnerSynced(shard.owner.id));
    });

  const subscribeComplete = (
    scope: string,
    listener: () => void,
  ): (() => void) => {
    // Shards of every scope report here, so only a changed answer is passed on.
    let known: boolean | null = null;
    let latest = 0;
    const check = () => {
      const sequence = ++latest;
      void Effect.runPromise(complete(scope)).then((now) => {
        if (sequence !== latest || now === known) return;
        const first = known === null;
        known = now;
        if (!first || now) listener();
      });
    };
    check();
    const unsubscribeSync = db.subscribeOwnerSync(check);
    const unsubscribeVisibility = addScopeVisibilityListener(scope, check);
    return () => {
      latest += 1;
      unsubscribeSync();
      unsubscribeVisibility();
    };
  };

  const whenHydrated: Effect.Effect<void> = Effect.flatMap(
    checkHydration,
    (done) =>
      done
        ? Effect.void
        : Effect.callback<void>((resume) => {
            const stop = subscribeHydration(() => resume(Effect.void));
            return Effect.sync(stop);
          }),
  );

  const restored: Effect.Effect<void> = options.holdWritesUntilHydrated
    ? whenHydrated
    : Effect.void;

  const beforeWrite: Effect.Effect<void> = options.holdWritesUntilHydrated
    ? Effect.suspend(() =>
        isHydrated
          ? Effect.void
          : traced(whenHydrated, (_, ms) => ({ _tag: "WriteHeld", ms })),
      )
    : Effect.void;

  // Every local pointer write reads the index it raises under this lock.
  const pointerLock = Semaphore.makeUnsafe(1);

  const movePointer = (
    scope: string,
    index: number,
  ): Effect.Effect<void, ShardDbError> =>
    Effect.gen(function* () {
      const nowMs = yield* Clock.currentTimeMillis;
      yield* writePointer(scope, index, nowMs);
      // The cached rows predate this write, whether or not its change notice came first.
      pointerVersion += 1;
      raiseFloor(scope, index);
      rotatedLocallyAtMs.set(scope, nowMs);
      yield* reconcile("rotation");
    });

  const isRotating = (scope: string): boolean => {
    const scopeDefinition = definition(scope);
    return (
      scopeDefinition.owner === "shard" && scopeDefinition.rotation !== null
    );
  };

  const advance = (scope: string, measured?: OwnerId) =>
    pointerLock.withPermits(1)(
      Effect.gen(function* () {
        if (!isRotating(scope))
          return { rotated: false, index: yield* activeIndex(scope) };
        yield* retainBeforeWrite(scope);
        const index = yield* activeIndex(scope);
        if (measured !== undefined && shardOwner(scope, index).id !== measured)
          return { rotated: false, index };
        yield* movePointer(scope, index + 1);
        return { rotated: true, index: index + 1 };
      }),
    );

  const rotate = (
    scope: string,
  ): Effect.Effect<number, ShardDbError | UnknownScope> =>
    Effect.map(advance(scope), ({ index }) => index);

  const whenOwnerSynced = (ownerId: OwnerId): Effect.Effect<void> =>
    Effect.callback<void>((resume) => {
      const check = () => {
        if (!db.isOwnerSynced(ownerId)) return;
        stop();
        resume(Effect.void);
      };
      const stop = db.subscribeOwnerSync(check);
      check();
      return Effect.sync(stop);
    });

  /** Syncs the shard's owner until the scope closes and tells whether it holds rows. */
  const probeHoldsRows = (scope: string, index: number) =>
    traced(
      probeShard(scope, index),
      (holdsRows, ms): StoreTrace => ({
        _tag: "RepairProbed",
        scope,
        index,
        owner: shardOwner(scope, index).id,
        holdsRows,
        ms,
      }),
    );

  const probeShard = (scope: string, index: number) =>
    Effect.gen(function* () {
      const owner = shardOwner(scope, index);
      yield* Effect.acquireRelease(
        Effect.sync(() => db.useOwner(owner)),
        (unuse) => Effect.sync(unuse),
      );
      yield* whenOwnerSynced(owner.id);
      const tables = yield* Effect.forEach(definition(scope).tables, (table) =>
        db.readTable(table),
      );
      return tables.some((rows) =>
        rows.some((row) => row.ownerId === owner.id),
      );
    });

  const repairPointer = (
    scope: keyof R & string,
  ): Effect.Effect<PointerRepair<keyof R & string> | null, ShardDbError> =>
    Effect.scoped(
      Effect.gen(function* () {
        let top = yield* activeIndex(scope);
        while (yield* probeHoldsRows(scope, top + 1)) top += 1;
        return yield* pointerLock.withPermits(1)(
          Effect.gen(function* () {
            const to = Math.max(top, yield* activeIndex(scope));
            const from = syncedIndexFrom(yield* readPointers, scope);
            if (to <= from) return null;
            yield* movePointer(scope, to);
            return { scope, from, to };
          }),
        );
      }),
    );

  const repairPointers = (): Effect.Effect<
    ReadonlyArray<PointerRepair<keyof R & string>>,
    ShardDbError
  > =>
    Effect.gen(function* () {
      yield* whenHydrated;
      onTrace?.({ _tag: "RepairStarted" });
      const repairs = yield* traced(
        Effect.forEach(scopeNames.filter(isRotating), repairPointer, {
          concurrency: "unbounded",
        }),
        (all, ms): StoreTrace => ({
          _tag: "RepairFinished",
          moved: all.filter((repair) => repair !== null).length,
          ms,
        }),
      );
      return repairs.filter((repair) => repair !== null);
    });

  const maybeRotate = (
    scope: string,
  ): Effect.Effect<RotationOutcome, ShardDbError | UnknownScope> =>
    Effect.gen(function* () {
      const scopeDefinition = definition(scope);
      if (scopeDefinition.owner === "app" || scopeDefinition.rotation === null)
        return { rotated: false, reason: "fixed" };
      const rule = scopeDefinition.rotation;
      const active = yield* activeOwner(scope);
      const usage = yield* traced(
        db.ownerUsage(active.id),
        (_, ms): StoreTrace => ({
          _tag: "UsageRead",
          scope,
          owner: active.id,
          ms,
        }),
      );
      if (usage.bytes < rule.maxBytes && usage.mutations < rule.maxMutations)
        return { rotated: false, reason: "belowThreshold" };
      const pointer = yield* readPointer(scope);
      const rotatedAt = [
        pointer?.rotatedAtMs,
        rotatedLocallyAtMs.get(scope),
      ].filter((at): at is number => typeof at === "number");
      const nowMs = yield* Clock.currentTimeMillis;
      const burst =
        (rule.burstBytes !== undefined && usage.bytes >= rule.burstBytes) ||
        (rule.burstMutations !== undefined &&
          usage.mutations >= rule.burstMutations);
      if (!burst && rotatedAt.some((at) => nowMs - at < rule.cooldownMs))
        return { rotated: false, reason: "cooldown" };
      const { rotated, index } = yield* advance(scope, active.id);
      return rotated ? { rotated, index } : { rotated, reason: "cooldown" };
    });

  const forget = (
    onlyScope?: string,
  ): Effect.Effect<ReadonlyArray<ForgottenShard>, ShardDbError> =>
    Effect.gen(function* () {
      const forgotten: ForgottenShard[] = [];
      for (const scope of onlyScope === undefined
        ? Object.keys(scopes)
        : [onlyScope]) {
        const policy = definition(scope);
        if (policy.owner !== "shard" || policy.forget === "never") continue;
        const visible = yield* visibleShards(scope);
        const active = yield* activeIndex(scope);
        const firstVisible = visible[0]?.index ?? 0;
        const localRows = yield* Effect.forEach(policy.tables, (table) =>
          db.readTable(table),
        );
        const localOwners = new Set(localRows.flat().map((row) => row.ownerId));
        const indexes = forgottenIndexes(policy, active).filter(
          (index) =>
            index >= firstVisible ||
            localOwners.has(derivedShardOwner(scope, index).id),
        );
        for (const index of indexes) {
          const owner = derivedShardOwner(scope, index);
          pendingBackgroundOwners.delete(owner.id);
          usedOwners.get(owner.id)?.();
          usedOwners.delete(owner.id);
          const deleted = yield* Effect.result(db.deleteOwner(owner));
          if (deleted._tag === "Failure") {
            yield* reconcile("forget");
            notifyVisibility(
              new Set([scope, ...forgotten.map((item) => item.scope)]),
            );
            return yield* Effect.fail(deleted.failure);
          }
          // Advance persisted retention only after Evolu confirms deletion.
          retain(scope, index + 1);
          initialized.add(scope);
          forgotten.push({ scope, index });
        }
      }
      if (forgotten.length > 0) {
        notifyVisibility(new Set(forgotten.map((item) => item.scope)));
      }
      return forgotten;
    });

  const subscribeWhere = <T extends keyof S & string>(
    scope: string,
    filter:
      | ({
          readonly table: T;
          readonly column: keyof S[T] & string;
          readonly values: ReadonlyArray<string>;
        } & CopiesWhereOptions)
      | null,
    listener: () => void,
  ): (() => void) => {
    const unsubscribeVisibility = addScopeVisibilityListener(scope, listener);
    const unsubscribes = [
      ...definition(scope).tables.map((table) =>
        table === filter?.table
          ? db.subscribeWhere(
              filter.table,
              filter.column,
              filter.values,
              listener,
              filter,
            )
          : db.subscribe(table, listener),
      ),
    ];
    return () => {
      unsubscribeVisibility();
      for (const unsubscribe of unsubscribes) unsubscribe();
    };
  };

  const subscribeTable = <T extends keyof S & string>(
    scope: string,
    table: T,
    listener: () => void,
  ): (() => void) => {
    const unsubscribeVisibility = addScopeVisibilityListener(scope, listener);
    const unsubscribeTable = db.subscribe(table, listener);
    return () => {
      unsubscribeVisibility();
      unsubscribeTable();
    };
  };

  const subscribePointers = (listener: () => void): (() => void) => {
    const notify = () => listener();
    pointerListeners.add(notify);
    return () => {
      pointerListeners.delete(notify);
    };
  };

  const followPointers = (
    onRotated: (rotation: ShardRotation<keyof R & string>) => void,
  ): (() => void) => {
    const seen = new Map<string, number>();
    const check = Effect.gen(function* () {
      yield* reconcile("pointers");
      const pointers = yield* readPointers;
      for (const scope of scopeNames) {
        if (definition(scope).owner === "app") continue;
        const index = activeIndexFrom(pointers, scope);
        const previous = seen.get(scope);
        seen.set(scope, index);
        if (previous === undefined || previous === index) continue;
        onRotated({ scope, index });
      }
    });
    // Checks run one after another so two pointer changes cannot interleave.
    let queue = Promise.resolve();
    const enqueue = () => {
      queue = queue.then(() => Effect.runPromise(check));
    };
    enqueue();
    return subscribePointers(enqueue);
  };

  return {
    appOwner,
    activeIndex,
    shardOwner,
    visibleShards,
    rows,
    copies,
    copiesOf,
    copiesOfIds,
    copiesWhere,
    oldestWhere,
    highest,
    insert: (scope, table, row, options) =>
      Effect.gen(function* () {
        yield* beforeWrite;
        const shards = yield* visibleShards(scope);
        retainForShards(scope, shards);
        const owner = activeOwnerOf(scope, shards);
        yield* upsertInto(
          table,
          owner,
          options?.revive === true ? reviving(row) : row,
        );
      }),
    insertRemoved: (scope, table, row) =>
      Effect.gen(function* () {
        yield* beforeWrite;
        const shards = yield* visibleShards(scope);
        retainForShards(scope, shards);
        const owner = activeOwnerOf(scope, shards);
        // An update of an unknown row creates it, without the insert's required columns.
        yield* db.mutate([
          {
            kind: "update",
            table,
            owner,
            row: { ...row, isDeleted: true },
          },
        ]);
      }),
    update,
    write,
    remove,
    ingest,
    foreignRows: (table, ownerId) =>
      Effect.map(db.readTable(table), (all) =>
        all.filter((row) => row.ownerId === ownerId),
      ),
    rotate,
    maybeRotate,
    syncOwners,
    prepareFullSync: () =>
      Effect.gen(function* () {
        if (db.refresh) yield* db.refresh;
        const owners = yield* syncOwners();
        restoreFirst = undefined;
        applyUsedOwners(owners, owners);
        return owners;
      }),
    hydrationOwners,
    subscribedOwners,
    reconcileSync,
    hydrated: checkHydration,
    subscribeHydration,
    restored,
    complete,
    subscribeComplete,
    repairPointers,
    forget,
    subscribe: (scope, listener) => subscribeWhere(scope, null, listener),
    subscribeTable,
    subscribeWhere,
    subscribePointers,
    followPointers,
  };
};
