import {
  activeNostrIdentityId,
  ContactId,
  createId,
  directConversationIdFor,
  laneOwnerFromMnemonic,
  linkyScopes,
  makeRecurringPaymentsRepository,
  mergeShardRows,
  type LinkyScope,
  type LinkyTable,
  type Owner,
} from "@linky-fit/linksync";
import {
  createEvoluShardDb,
  LinkyEvoluSchema,
} from "@linky-fit/linksync/evolu";
import {
  evoluAtom,
  type OpenedEvolu,
} from "@linky-fit/linky-core/state/session/evolu";
import {
  readLinkyStore,
  setMessagesRotation,
} from "@linky-fit/linky-core/state/session/store";
import { recurringPaymentUpdate } from "@linky-fit/linky-core/lib/recurringPaymentStore";
import {
  seedAccountHistory,
  type AccountHistory,
  type SeededAccountSummary,
} from "@linky-fit/linky-core/e2e/seedAccountHistory";
import {
  seedCashuHistory,
  type CashuHistory,
} from "@linky-fit/linky-core/e2e/seedCashuHistory";
import {
  editPatch,
  readRecurringPaymentOrder,
} from "@linky-fit/recurring-payment";
import { Effect } from "effect";
import type { AtomRegistry } from "effect/reactivity";

type Row = Readonly<Record<string, unknown>>;

/** The shard store as the Playwright suite reads and seeds it, named as in the Vite build's hooks. */
export interface E2eStoreHooks {
  /** Whether the shard store is hydrated; false until the app has booted. */
  readonly hydrated: () => Promise<boolean>;
  /** Live rows of a table merged across the scope's visible shards. */
  readonly shardRows: (
    scope: string,
    table: string,
  ) => Promise<ReadonlyArray<Row>>;
  /** The owner id of one shard of a scope, whether or not it is visible. */
  readonly shardOwnerId: (scope: string, index: number) => Promise<string>;
  readonly syncOwnerIds: () => Promise<ReadonlyArray<string>>;
  readonly appOwnerId: () => Promise<string>;
  /** Opts the owners of BIP-39 mnemonics into sync, as legacy lanes, and returns their ids, in order. */
  readonly useOwners: (
    mnemonics: ReadonlyArray<string>,
  ) => ReadonlyArray<string>;
  /** A raw Evolu upsert under the app owner or one a test named; resolves once the row is stored. */
  readonly upsert: (table: string, row: Row, ownerId: string) => Promise<void>;
  readonly createId: () => string;
  /** Unsubscribes and deletes the local copy of shards outside every forgettable scope's window. */
  readonly forget: () => Promise<
    ReadonlyArray<{ readonly scope: string; readonly index: number }>
  >;
  /** Rotates the messages shard after a few writes instead of at the production limits. */
  readonly setMessagesRotation: (enabled: boolean) => void;
  /** The direct conversation's id for a contact, as the lane migration derives it. */
  readonly directConversationIdFor: (contactId: string) => string;
  readonly activeNostrIdentityId: string;
  /** Restarts recurring payment `id`'s schedule at `atSec`, so its next run is due then. */
  readonly makeRecurringDue: (id: string, atSec: number) => Promise<void>;
  /** Fills the cashu shards with a long-lived wallet's spent history; resolves to the active shard index. */
  readonly seedCashuHistory: (history: CashuHistory) => Promise<number>;
  /** Populates contacts, messages, transactions and cashu across rotated shards. */
  readonly seedAccountHistory: (
    history: AccountHistory,
  ) => Promise<SeededAccountSummary>;
}

const isSchemaTable = (table: string): boolean => table in LinkyEvoluSchema;
const isScope = (scope: string): scope is LinkyScope => scope in linkyScopes;
const isShardTable = (scope: LinkyScope, table: string): table is LinkyTable =>
  linkyScopes[scope].tables.some((known) => known === table);

const upsertRow = (
  { evolu }: OpenedEvolu,
  owner: Owner,
  table: string,
  row: Row,
): Promise<void> =>
  new Promise((resolve, reject) => {
    if (!isSchemaTable(table)) {
      reject(new Error(`unknown table ${table}`));
      return;
    }
    // Evolu's upsert is typed per table; the hook is table-dynamic.
    Reflect.apply(evolu.upsert, evolu, [
      table,
      row,
      { owner, onSuccess: resolve, onError: reject },
    ]);
  });

/** The store hooks over the registry the booted app runs on, which `getRegistry` holds once it has booted. */
export const makeStoreHooks = (
  getRegistry: () => AtomRegistry.AtomRegistry | null,
): E2eStoreHooks => {
  const registry = () => {
    const current = getRegistry();
    if (current === null) throw new Error("The app has not booted");
    return current;
  };
  const opened = (): OpenedEvolu => {
    const evolu = registry().get(evoluAtom);
    if (evolu === null) throw new Error("No Evolu database while signed out");
    return evolu;
  };
  const store = () => readLinkyStore(registry());
  let shardDb: ReturnType<typeof createEvoluShardDb> | null = null;
  const db = () => {
    const { evolu, run, hasEvoluRelay } = opened();
    shardDb ??= createEvoluShardDb(evolu, {
      syncState: run.deps.syncState,
      hasEvoluRelay,
    });
    return shardDb;
  };
  const owners = new Map<string, Owner>();
  const ownerOf = (ownerId: string): Owner => {
    const { appOwner } = opened().evolu;
    const owner = ownerId === appOwner.id ? appOwner : owners.get(ownerId);
    if (owner === undefined) throw new Error(`unknown owner ${ownerId}`);
    return owner;
  };
  return {
    hydrated: async () =>
      getRegistry() !== null && Effect.runPromise((await store()).hydrated),
    shardRows: async (scope, table) => {
      if (!isScope(scope)) throw new Error(`unknown scope ${scope}`);
      if (!isShardTable(scope, table))
        throw new Error(`${table} is not in scope ${scope}`);
      const shards = await Effect.runPromise(
        (await store()).visibleShards(scope),
      );
      const rows = await Effect.runPromise(db().readTable(table));
      return mergeShardRows(
        rows,
        new Map(shards.map((shard) => [shard.owner.id, shard.index])),
      )
        .filter((row) => row.isDeleted !== 1)
        .map((row) => Object.fromEntries(Object.entries(row)));
    },
    shardOwnerId: async (scope, index) => {
      if (!isScope(scope)) throw new Error(`unknown scope ${scope}`);
      const owner = (await store()).shardOwner(scope, index);
      owners.set(owner.id, owner);
      return owner.id;
    },
    syncOwnerIds: async () =>
      (await Effect.runPromise((await store()).syncOwners())).map(
        (owner) => owner.id,
      ),
    appOwnerId: () => Promise.resolve(opened().evolu.appOwner.id),
    useOwners: (mnemonics) =>
      mnemonics.map((mnemonic) => {
        const owner = laneOwnerFromMnemonic(mnemonic);
        if (owner === null) throw new Error("not a mnemonic");
        owners.set(owner.id, owner);
        opened().evolu.useOwner(owner);
        return owner.id;
      }),
    upsert: (table, row, ownerId) =>
      upsertRow(opened(), ownerOf(ownerId), table, row),
    createId: () => createId(),
    forget: async () => [
      ...(await Effect.runPromise((await store()).forget())),
    ],
    setMessagesRotation,
    directConversationIdFor: (contactId) => {
      const decoded = ContactId.fromUnknown(contactId);
      return decoded.ok ? directConversationIdFor(decoded.value) : "";
    },
    activeNostrIdentityId,
    makeRecurringDue: async (id, atSec) => {
      const payments = makeRecurringPaymentsRepository(await store());
      const order = (await Effect.runPromise(payments.all))
        .map(readRecurringPaymentOrder)
        .find((candidate) => candidate?.id === id);
      if (!order) throw new Error(`unknown recurring payment ${id}`);
      await Effect.runPromise(
        payments.update(order.id, {
          anchorAtSec: atSec,
          ...recurringPaymentUpdate(editPatch(order, atSec)),
        }),
      );
    },
    seedCashuHistory: async (history) =>
      seedCashuHistory(await store(), db().mutate, history),
    seedAccountHistory: async (history) =>
      seedAccountHistory(await store(), db().mutate, history),
  };
};
