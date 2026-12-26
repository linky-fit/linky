import type { AppOwner } from "@evolu/common";
import {
  appOwnerFromMnemonic,
  type BackgroundSubscribeBatch,
  type StoreTrace,
  type ShardDb,
  type ShardRetention,
} from "../core";
import {
  createLinkyStore,
  type LinkyDbSchema,
  type LinkyScope,
  type LinkyScopes,
  type LinkyStore,
} from "../model";
import type { KeyValueStorage } from "./keyValueStorage";

/** Set while this device holds an account it adopted whose data, shard pointers included, has not arrived yet. */
const awaitingFirstHydrationKey = (appOwnerId: AppOwner["id"]): string =>
  `linky.shards.awaitingFirstHydration.${appOwnerId}`;

const newHydrationMarker = (): string =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/**
 * Marks the account of `appMnemonic` as adopted by this device, so its store
 * holds every write until the account first hydrates. Call it on restore or
 * before clearing local data, before the store opens. Each call writes a fresh
 * token so an already-open tab hydrating an older database cannot clear it.
 */
export const markAwaitingFirstHydration = (
  kv: KeyValueStorage,
  appMnemonic: string,
): void => {
  const owner = appOwnerFromMnemonic(appMnemonic);
  if (owner)
    kv.setItem(awaitingFirstHydrationKey(owner.id), newHydrationMarker());
};

/** Whether this device adopted the account of `appOwnerId` and its data has not arrived yet. */
export const isAwaitingFirstHydration = (
  kv: KeyValueStorage,
  appOwnerId: AppOwner["id"],
): boolean => {
  const marker = kv.getItem(awaitingFirstHydrationKey(appOwnerId));
  return marker !== null && marker !== "";
};

// Without any Evolu relay, only a device awaiting its first hydration stays unhydrated.
const withNoRelaySync = (
  db: ShardDb<LinkyDbSchema>,
  synced: boolean,
): ShardDb<LinkyDbSchema> => ({
  ...db,
  isOwnerSynced: () => synced,
  subscribeOwnerSync: () => () => {},
});

/**
 * The account's store, holding every write while the device awaits the
 * account's first hydration or starts from an empty temporary database backed
 * by an Evolu relay; hydration ends the wait for good.
 */
export const createAccountStore = (
  db: ShardDb<LinkyDbSchema>,
  appOwner: AppOwner,
  {
    kv,
    hasEvoluRelay,
    memoryOnly = false,
    ...options
  }: {
    readonly kv: KeyValueStorage;
    readonly scopes?: LinkyScopes;
    readonly retention?: ShardRetention;
    readonly hasEvoluRelay: boolean;
    readonly memoryOnly?: boolean;
    readonly backgroundSubscribe?: BackgroundSubscribeBatch;
    readonly restoreFirst?: ReadonlyArray<LinkyScope>;
    readonly onTrace?: (trace: StoreTrace) => void;
  },
): LinkyStore => {
  const key = awaitingFirstHydrationKey(appOwner.id);
  const marker = kv.getItem(key);
  const awaitingFirstHydration = isAwaitingFirstHydration(kv, appOwner.id);
  const holdWritesUntilHydrated =
    awaitingFirstHydration || (memoryOnly && hasEvoluRelay);
  const { retention, ...rest } = options;
  const store = createLinkyStore(
    hasEvoluRelay ? db : withNoRelaySync(db, !awaitingFirstHydration),
    appOwner,
    {
      ...rest,
      ...(!memoryOnly && retention !== undefined ? { retention } : {}),
      holdWritesUntilHydrated,
    },
  );
  if (awaitingFirstHydration && !memoryOnly)
    store.subscribeHydration(() => {
      if (kv.getItem(key) === marker) kv.removeItem(key);
    });
  return store;
};
