import * as LS from "@linky-fit/linksync";
import { isAwaitingFirstHydration } from "@linky-fit/linksync/evolu";
import {
  useHydrated,
  useLiveValue,
  type LiveSource,
} from "@linky-fit/linksync/react";
import * as LR from "@linky-fit/linkstr-react";
import { Effect } from "effect";
import type { AsyncResult, Atom } from "effect/reactivity";
import React from "react";
import { reportAppLog } from "../inspector/appLog";
import { listingRecordsAtom } from "../state/contacts/listingRows";
import * as CRM from "../state/contacts/readModel";
import { messageRowsAtom } from "../state/messages/readModel";
import { platformAtom } from "../state/platform";
import { rotatingShardScopeAtom } from "../state/session/evoluSettings";
import * as S from "../state/session/store";
import * as H from "../state/wallet/history";
import { getUnknownErrorMessage } from "../utils/unknown";

const NO_MSGS: ReadonlyArray<LS.MessageRecord> = [];
const NO_LISTS: ReadonlyArray<LS.ListingRecord> = [];
const NO_SUMS: ReadonlyArray<ShardSummary> = [];
const NO_IDS: ReadonlyArray<string> = [];
const SCOPES = Object.keys(LS.linkyScopes).filter((s): s is LS.LinkyScope =>
  Object.hasOwn(LS.linkyScopes, s),
);
const useS = <A, E>(a: Atom.Atom<AsyncResult.AsyncResult<A, E>>) =>
  LR.useAtomSuspense(a).value;

export const useLinkyStore = () => useS(S.linkyStoreAtom);
export const useAppOwnerId = () => useS(S.appOwnerIdAtom);
export const useContactsRepository = () => useS(S.contactsRepositoryAtom);
export const useContactRows = () => LR.useAtomValue(CRM.contactRowsAtom);
export const useConversationsRepository = () =>
  useS(S.conversationsRepositoryAtom);
export const useConversationRows = () =>
  LR.useAtomValue(CRM.conversationRowsAtom);
export const useInboxCursorsRepository = () =>
  useS(S.inboxCursorsRepositoryAtom);
export const useUnknownSendersRepository = () =>
  useS(S.unknownSendersRepositoryAtom);
export const useMessageRows = () => LR.useAtomValue(messageRowsAtom) ?? NO_MSGS;
export const useIdentityRepository = () => useS(S.identityRepositoryAtom);
export const useSettingsRepository = () => useS(S.settingsRepositoryAtom);
export const useTransactionsRepository = () =>
  useS(S.transactionsRepositoryAtom);
export const useTransactionRecords = () =>
  LR.useAtomValue(H.transactionRecordsAtom);
export const useRecurringPaymentsRepository = () =>
  useS(S.recurringPaymentsRepositoryAtom);
export const useRecurringPaymentRecords = () =>
  LR.useAtomValue(H.recurringPaymentRecordsAtom);
export const useListingsRepository = () => useS(S.listingsRepositoryAtom);
export const useListingRecords = () =>
  LR.useAtomValue(listingRecordsAtom) ?? NO_LISTS;
export const useOnchainTransfersRepository = () =>
  useS(S.onchainTransfersRepositoryAtom);
export const useOnchainTransferRecords = () =>
  LR.useAtomValue(H.onchainTransferRecordsAtom);
export const useWalletRepository = () => useS(S.walletRepositoryAtom);

export const useLoadedRows = <Row>(repo: LiveSource<ReadonlyArray<Row>>) =>
  useLiveValue<ReadonlyArray<Row> | undefined>(repo, undefined);

export const useLoadedSetting = <K extends LS.SettingKey>(key: K) => {
  const s = useSettingsRepository();
  const src = React.useMemo(
    () => ({ all: s.get(key), subscribe: s.subscribe }),
    [key, s],
  );
  return useLiveValue<LS.SettingValues[K] | null | undefined>(src, undefined);
};
export const useSetting = <K extends LS.SettingKey>(key: K) =>
  useLoadedSetting(key) ?? null;

export interface ShardSummary {
  readonly scope: LS.LinkyScope;
  readonly index: number;
  readonly ownerId: string;
  readonly visibleOwnerIds: ReadonlyArray<string>;
  readonly rotates: boolean;
}

const usePointerLive = <A>(all: Effect.Effect<A>, init: A) => {
  const store = useLinkyStore();
  const src = React.useMemo(
    () => ({ all, subscribe: store.subscribePointers }),
    [all, store.subscribePointers],
  );
  return useLiveValue(src, init);
};

export const useShardSummaries = (): ReadonlyArray<ShardSummary> => {
  const store = useLinkyStore();
  const all = React.useMemo(
    () =>
      Effect.forEach(SCOPES, (scope) =>
        Effect.map(
          store.visibleShards(scope),
          (shards): ShardSummary => ({
            scope,
            index: shards.at(-1)?.index ?? 0,
            ownerId: shards.at(-1)?.owner.id ?? "",
            visibleOwnerIds: shards.map((s) => s.owner.id),
            rotates:
              LS.linkyScopes[scope].owner === "shard" &&
              LS.linkyScopes[scope].rotation !== null,
          }),
        ),
      ),
    [store],
  );
  return usePointerLive(all, NO_SUMS);
};

export const useSyncOwnerIds = (): ReadonlyArray<string> => {
  const store = useLinkyStore();
  const all = React.useMemo(
    () => Effect.map(store.syncOwners(), (os) => os.map((o) => o.id)),
    [store],
  );
  return usePointerLive(all, NO_IDS);
};

export const useShardRotation = () => {
  const store = useLinkyStore();
  const [busyScope, setBusyScope] = LR.useAtom(rotatingShardScopeAtom);
  const rotate = React.useCallback(
    async (scope: LS.LinkyScope) => {
      setBusyScope(scope);
      try {
        await Effect.runPromise(store.rotate(scope));
      } catch (e) {
        reportAppLog({
          tag: "evolu.shardRotationFailed",
          summary: `Manual rotation of the ${scope} shard failed`,
          payload: { scope, error: getUnknownErrorMessage(e, "unknown") },
        });
      } finally {
        setBusyScope(null);
      }
    },
    [setBusyScope, store],
  );
  return { busyScope, rotate };
};

export const useAccountHydrated = () => useHydrated(useLinkyStore());
export const useAwaitingFirstHydration = () =>
  isAwaitingFirstHydration(
    LR.useAtomValue(platformAtom).kv,
    useLinkyStore().appOwner.id,
  );
