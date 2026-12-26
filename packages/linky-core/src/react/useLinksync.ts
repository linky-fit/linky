import {
  linkyScopes,
  type ContactRecord,
  type ContactsRepository,
  type ConversationRecord,
  type ConversationsRepository,
  type IdentityRepository,
  type InboxCursorsRepository,
  type LinkyScope,
  type LinkyStore,
  type ListingRecord,
  type ListingsRepository,
  type MessageRecord,
  type OnchainTransferRecord,
  type OnchainTransfersRepository,
  type SettingKey,
  type RecurringPaymentRecord,
  type RecurringPaymentsRepository,
  type SettingsRepository,
  type SettingValues,
  type TransactionRecord,
  type TransactionsRepository,
  type UnknownSendersRepository,
  type WalletRepository,
} from "@linky-fit/linksync";
import { isAwaitingFirstHydration } from "@linky-fit/linksync/evolu";
import {
  useHydrated,
  useLiveValue,
  type LiveSource,
} from "@linky-fit/linksync/react";
import type { StoredOperation } from "@linky-fit/linkshu";
import {
  useAtom,
  useAtomSuspense,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import { Effect } from "effect";
import React from "react";
import { reportAppLog } from "../inspector/appLog";
import { isLaneMigrationDoneLocally } from "../lib/laneToShardMigration";
import { getUnknownErrorMessage } from "../utils/unknown";
import {
  contactRowsAtom,
  conversationRowsAtom,
} from "../state/contacts/readModel";
import { messageRowsAtom } from "../state/messages/readModel";
import {
  contactsRepositoryAtom,
  conversationsRepositoryAtom,
  identityRepositoryAtom,
  appOwnerIdAtom,
  inboxCursorsRepositoryAtom,
  linkyStoreAtom,
  listingsRepositoryAtom,
  onchainTransfersRepositoryAtom,
  recurringPaymentsRepositoryAtom,
  settingsRepositoryAtom,
  transactionsRepositoryAtom,
  unknownSendersRepositoryAtom,
  walletRepositoryAtom,
} from "../state/session/store";
import { rotatingShardScopeAtom } from "../state/session/evoluSettings";
import { platformAtom } from "../state/platform";
import { evoluAtom } from "../state/session/evolu";
import { listingRecordsAtom } from "../state/contacts/listingRows";
import {
  onchainTransferRecordsAtom,
  recurringPaymentRecordsAtom,
  transactionRecordsAtom,
  walletOperationsAtom,
} from "../state/wallet/history";

const NO_MESSAGES: ReadonlyArray<MessageRecord> = [];
const NO_LISTINGS: ReadonlyArray<ListingRecord> = [];

/** The session's shard store; suspends until the local database has answered. */
export const useLinkyStore = (): LinkyStore =>
  useAtomSuspense(linkyStoreAtom).value;

/** The session's app owner id; suspends like `useLinkyStore`. */
export const useAppOwnerId = (): string =>
  useAtomSuspense(appOwnerIdAtom).value;

export const useContactsRepository = (): ContactsRepository =>
  useAtomSuspense(contactsRepositoryAtom).value;

export const useContactRows = (): ReadonlyArray<ContactRecord> =>
  useAtomValue(contactRowsAtom);

export const useConversationsRepository = (): ConversationsRepository =>
  useAtomSuspense(conversationsRepositoryAtom).value;

export const useConversationRows = (): ReadonlyArray<ConversationRecord> =>
  useAtomValue(conversationRowsAtom);

export const useInboxCursorsRepository = (): InboxCursorsRepository =>
  useAtomSuspense(inboxCursorsRepositoryAtom).value;

export const useUnknownSendersRepository = (): UnknownSendersRepository =>
  useAtomSuspense(unknownSendersRepositoryAtom).value;

export const useMessageRows = (): ReadonlyArray<MessageRecord> =>
  useAtomValue(messageRowsAtom) ?? NO_MESSAGES;

export const useIdentityRepository = (): IdentityRepository =>
  useAtomSuspense(identityRepositoryAtom).value;

export const useSettingsRepository = (): SettingsRepository =>
  useAtomSuspense(settingsRepositoryAtom).value;

/** A repository's rows, merged across shards and kept current; `undefined` until the first read answers. */
export const useLoadedRows = <Row>(
  repository: LiveSource<ReadonlyArray<Row>>,
): ReadonlyArray<Row> | undefined =>
  useLiveValue<ReadonlyArray<Row> | undefined>(repository, undefined);

/** One synced setting value, kept current; `null` when absent and `undefined` until read. */
export const useLoadedSetting = <K extends SettingKey>(
  key: K,
): SettingValues[K] | null | undefined => {
  const settings = useSettingsRepository();
  const source = React.useMemo(
    () => ({ all: settings.get(key), subscribe: settings.subscribe }),
    [key, settings],
  );
  return useLiveValue<SettingValues[K] | null | undefined>(source, undefined);
};

/** One synced setting value, kept current; `null` until read or when absent. */
export const useSetting = <K extends SettingKey>(
  key: K,
): SettingValues[K] | null => useLoadedSetting(key) ?? null;

export const useTransactionsRepository = (): TransactionsRepository =>
  useAtomSuspense(transactionsRepositoryAtom).value;

export const useTransactionRecords = (): ReadonlyArray<TransactionRecord> =>
  useAtomValue(transactionRecordsAtom);

export const useRecurringPaymentsRepository = (): RecurringPaymentsRepository =>
  useAtomSuspense(recurringPaymentsRepositoryAtom).value;

export const useRecurringPaymentRecords =
  (): ReadonlyArray<RecurringPaymentRecord> =>
    useAtomValue(recurringPaymentRecordsAtom);

export const useListingsRepository = (): ListingsRepository =>
  useAtomSuspense(listingsRepositoryAtom).value;

export const useListingRecords = (): ReadonlyArray<ListingRecord> =>
  useAtomValue(listingRecordsAtom) ?? NO_LISTINGS;

export const useOnchainTransfersRepository = (): OnchainTransfersRepository =>
  useAtomSuspense(onchainTransfersRepositoryAtom).value;

export const useOnchainTransferRecords =
  (): ReadonlyArray<OnchainTransferRecord> =>
    useAtomValue(onchainTransferRecordsAtom);

/** linkshu's stores over the cashu shards; the wallet runtime is built on it. */
export const useWalletRepository = (): WalletRepository =>
  useAtomSuspense(walletRepositoryAtom).value;

export const useWalletOperations = (): ReadonlyArray<StoredOperation> =>
  useAtomValue(walletOperationsAtom);

export interface ShardSummary {
  readonly scope: LinkyScope;
  readonly index: number;
  /** The active shard's owner id. */
  readonly ownerId: string;
  readonly visibleOwnerIds: ReadonlyArray<string>;
  readonly rotates: boolean;
}

const NO_SUMMARIES: ReadonlyArray<ShardSummary> = [];
const NO_OWNER_IDS: ReadonlyArray<string> = [];
const SCOPES = Object.keys(linkyScopes).filter((scope): scope is LinkyScope =>
  Object.hasOwn(linkyScopes, scope),
);

/** Index, owner ids and visible shard count of every scope, kept current across rotations. */
export const useShardSummaries = (): ReadonlyArray<ShardSummary> => {
  const store = useLinkyStore();
  const source = React.useMemo(
    () => ({
      all: Effect.forEach(SCOPES, (scope) =>
        Effect.map(
          store.visibleShards(scope),
          (shards): ShardSummary => ({
            scope,
            index: shards.at(-1)?.index ?? 0,
            ownerId: shards.at(-1)?.owner.id ?? "",
            visibleOwnerIds: shards.map((shard) => shard.owner.id),
            rotates:
              linkyScopes[scope].owner === "shard" &&
              linkyScopes[scope].rotation !== null,
          }),
        ),
      ),
      subscribe: store.subscribePointers,
    }),
    [store],
  );
  return useLiveValue(source, NO_SUMMARIES);
};

/** The owner ids the store syncs: the app owner and every visible shard. */
export const useSyncOwnerIds = (): ReadonlyArray<string> => {
  const store = useLinkyStore();
  const source = React.useMemo(
    () => ({
      all: Effect.map(store.syncOwners(), (owners) =>
        owners.map((owner) => owner.id),
      ),
      subscribe: store.subscribePointers,
    }),
    [store],
  );
  return useLiveValue(source, NO_OWNER_IDS);
};

/** The debug page's manual rotation of a scope's shard. */
export const useShardRotation = () => {
  const store = useLinkyStore();
  const [busyScope, setBusyScope] = useAtom(rotatingShardScopeAtom);
  const rotate = React.useCallback(
    async (scope: LinkyScope) => {
      setBusyScope(scope);
      try {
        await Effect.runPromise(store.rotate(scope));
      } catch (error) {
        reportAppLog({
          tag: "evolu.shardRotationFailed",
          summary: `Manual rotation of the ${scope} shard failed`,
          payload: { scope, error: getUnknownErrorMessage(error, "unknown") },
        });
      } finally {
        setBusyScope(null);
      }
    },
    [setBusyScope, store],
  );
  return { busyScope, rotate };
};

/** Whether the account's data has arrived from an Evolu relay; see `ShardStore.hydrated`. */
export const useAccountHydrated = (): boolean => useHydrated(useLinkyStore());

/** How long something may wait for a complete scope before the user is told. */
export const SYNC_WAIT_NOTICE_MS = 15_000;

/** Whether every visible shard of the scope has synced; see `ShardStore.complete`. */
export const useScopeComplete = (scope: LinkyScope): boolean => {
  const store = useLinkyStore();
  const source = React.useMemo(
    () => ({
      all: store.complete(scope),
      subscribe: (listener: () => void) =>
        store.subscribeComplete(scope, listener),
    }),
    [scope, store],
  );
  return useLiveValue(source, false);
};

/** Rows read together with whether they are all of the account's. */
export interface ScopeRows<Row> {
  /** `undefined` until the first read answers. */
  readonly rows: ReadonlyArray<Row> | undefined;
  /** The scope was complete before `rows` were read, so no retired shard can still change them. */
  readonly complete: boolean;
}

interface CurrentScopeRows<Row> extends ScopeRows<Row> {
  /** Whether a read right now would answer the same; a change reaches `rows` only a read and a render later. */
  readonly isCurrent: () => Promise<boolean>;
}

const UNREAD: ScopeRows<never> = { rows: undefined, complete: false };

/** A repository's rows for a write that needs all of them; `scope` is the one the repository stores in. */
export const useScopeRows = <Row>(
  scope: LinkyScope,
  repository: LiveSource<ReadonlyArray<Row>>,
): CurrentScopeRows<Row> => {
  const store = useLinkyStore();
  const source = React.useMemo(
    () => ({
      // In this order: rows read before the check could predate the last shard.
      all: Effect.flatMap(store.complete(scope), (complete) =>
        Effect.map(
          repository.all,
          (rows): ScopeRows<Row> => ({
            rows,
            complete,
          }),
        ),
      ),
      subscribe: (listener: () => void) => {
        const unsubscribeRows = repository.subscribe(listener);
        const unsubscribeComplete = store.subscribeComplete(scope, listener);
        return () => {
          unsubscribeRows();
          unsubscribeComplete();
        };
      },
    }),
    [repository, scope, store],
  );
  const read = useLiveValue<ScopeRows<Row>>(source, UNREAD);
  return React.useMemo(
    () => ({
      ...read,
      isCurrent: async () =>
        JSON.stringify(await Effect.runPromise(source.all)) ===
        JSON.stringify(read),
    }),
    [read, source],
  );
};

/** Whether this device restored the account and its data has not arrived yet; read once per render. */
export const useAwaitingFirstHydration = (): boolean =>
  isAwaitingFirstHydration(
    useAtomValue(platformAtom).kv,
    useLinkyStore().appOwner.id,
  );

/**
 * Whether this device already held the account's data when the app started, so
 * a user's action may run on it while no Evolu relay answers. False on a
 * restored device, in a temporary session, and until the first lane migration
 * finished. Read once per render.
 */
export const useHoldsAccountData = (): boolean => {
  const { kv } = useAtomValue(platformAtom);
  const temporary = useAtomValue(evoluAtom)?.memoryOnly === true;
  return (
    !useAwaitingFirstHydration() && !temporary && isLaneMigrationDoneLocally(kv)
  );
};
