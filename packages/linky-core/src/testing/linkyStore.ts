import { createAppOwner, OwnerSecret } from "@evolu/common";
import { Effect } from "effect";
import {
  createLinkyStore,
  linkyTableColumns,
  makeInMemoryShardDb,
  shardPointerId,
  type LinkyDbSchema,
} from "@linky-fit/linksync";

/** A linksync store over the in-memory port, for hooks and helpers that take a repository. */
export const makeTestLinkyStore = (
  seed = 1,
  dbOptions: { readonly holdSync?: boolean } = {},
) => {
  const appOwner = createAppOwner(
    OwnerSecret.orThrow(new Uint8Array(32).fill(seed)),
  );
  const db = makeInMemoryShardDb<LinkyDbSchema>(linkyTableColumns, dbOptions);
  return { appOwner, db, store: createLinkyStore(db, appOwner) };
};

/**
 * A returning device whose contacts pointer is at shard 3, so shards 0 and 1
 * are retired: `hydrate` ends the sync rounds hydration waits for,
 * `syncRetired` those of the retired shards. `retired` is shard 0's owner, to
 * write what another device changed there.
 */
export const makeReturningLinkyStore = () => {
  const { appOwner, db, store } = makeTestLinkyStore(1, { holdSync: true });
  Effect.runSync(
    db.mutate([
      {
        kind: "upsert",
        table: "shardPointer",
        owner: appOwner,
        row: { id: shardPointerId("contacts"), scope: "contacts", index: 3 },
      },
    ]),
  );
  Effect.runSync(store.reconcileSync());
  const finish = (owners: ReadonlyArray<{ readonly id: typeof appOwner.id }>) =>
    owners.forEach((owner) => db.finishSync(owner.id));
  return {
    db,
    store,
    retired: store.shardOwner("contacts", 0),
    hydrate: () => finish(Effect.runSync(store.hydrationOwners())),
    syncRetired: () => finish(Effect.runSync(store.syncOwners())),
  };
};
