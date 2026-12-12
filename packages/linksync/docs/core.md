# Core

Create a store with `createShardStore<Schema, typeof scopes>({ db, appOwner, scopes })` or `createLinkyStore(db, appOwner, options?)`. Errors are `ShardDbError`, `RowNotFound`, `UnknownScope`.

## Lifecycle

1. Call `reconcileSync()` after creation to subscribe the app owner and priority shards (`hydrationOwners()`), expanding to all visible shards (`syncOwners()`) after hydration.
2. Call `followPointers(onRotated)` once for the store's lifetime to track local and remote rotations.
3. Pass `holdWritesUntilHydrated: true` on restored/empty relay-backed devices (via `markAwaitingFirstHydration` / `isAwaitingFirstHydration`) so writes wait until pointers and visible shards hydrate.
4. Run `repairPointers()` in the background: once hydrated, probes shards above each rotating pointer and advances pointers monotonically.
5. Call `forget(scope?)` only on user action to unsubscribe and locally delete shards outside a forgettable scope's window, advancing device-local `ShardRetention` only after each confirmed `deleteOwner`.

## Hydration & subscriptions

`hydrated` latches true once the app owner and all `hydrationOwners()` finish a clean relay sync round (`completeAt !== null`). `subscribeHydration` fires once. `subscribe(scope, fn)`, `subscribeTable(scope, table, fn)`, `subscribeWhere(scope, filter, fn)` and `subscribePointers(fn)` notify on table and visibility changes. `onTrace` receives `StoreTrace` events.
