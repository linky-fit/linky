# Ports

## `ShardDb`

Storage port mirroring Evolu: owner-partitioned tables, atomic `mutate` batches with read-after-write consistency, `readTable`, `readCopies`, `readCopiesWhere`, `readOldest`, `readHighest`, `subscribe`/`subscribeWhere`, `useOwner`, `isOwnerSynced`/`subscribeOwnerSync`, `ownerUsage`, `deleteOwner`, optional `onOwnerDeleted`.

## In-memory

`makeInMemoryShardDb<Schema>(tableColumns, { holdSync? })` provides a synchronous in-memory port for tests (`usedOwners()`, `finishSync(ownerId)`). Pass `linkyTableColumns` for `LinkyDbSchema`.

## Evolu 8 (`@linky-fit/linksync/evolu`)

- `createEvoluShardDb(evolu, options)`: validates every mutation before queueing one Evolu transaction, maps `isDeleted` booleans, tracks changes via one O(1) `evolu_history` head subscription to invalidate only changed tables, filters `subscribeWhere`, and advances sync freshness only after clean routes (`completeAt !== null`).
- `openLinkyEvolu(run, options)` opens `LinkyEvoluSchema` (throwing `DeviceStorageUnavailableError` when unpersisted and `!memoryOnly`, or `InvalidAppMnemonic` on invalid mnemonic). Follow with `awaitDatabaseReady(evolu, run.deps.evoluError)` (`classifyEvoluOpenError` maps startup refusals) and `openLinkyStore(evolu, options)` — or use `openLinkyDatabase(run, options)` to run all steps together.
- `makeEvoluRelaySettings`, `normalizeEvoluRelayUrl`, `toEvoluTransports`, `syncStateQuotaErrors` manage relay config and quota diagnostics.
