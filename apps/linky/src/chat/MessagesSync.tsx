import type { AppMessageReceived, InboxDelivery } from "@linky-fit/linkstr";
import { useAtomValue, useOutboxResults } from "@linky-fit/linkstr-react";
import type { OnchainTransferId } from "@linky-fit/linksync";
import { notifyOnchainTransferUpdate } from "@linky-fit/linky-core/lib/onchainTransferNotifications";
import { applyOutboxResult } from "@linky-fit/linky-core/lib/outboxResults";
import { kvSentSeenReceipts } from "@linky-fit/linky-core/lib/sentSeenReceipts";
import { useDisplayContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useProfileCache } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import {
  usePendingUnknownContactAdd,
  useRestoreContactsWithUnread,
} from "@linky-fit/linky-core/react/messages/useContactRestore";
import { useInboxMessageState } from "@linky-fit/linky-core/react/messages/useInboxMessageState";
import { useLinkstrInboxSync } from "@linky-fit/linky-core/react/messages/useLinkstrInboxSync";
import { useMessagesCommands } from "@linky-fit/linky-core/react/messages/useMessagesCommands";
import { usePeerSeenWindows } from "@linky-fit/linky-core/react/messages/usePeerSeenWindows";
import { useUnknownSenderProfiles } from "@linky-fit/linky-core/react/messages/useUnknownSenderProfiles";
import { useUnknownSenderReassignment } from "@linky-fit/linky-core/react/messages/useUnknownSenderReassignment";
import { usePushToast, useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import {
  useAccountHydrated,
  useConversationsRepository,
  useOnchainTransfersRepository,
  useUnknownSendersRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import {
  chatMessagesAtom,
  messagesVisibleSinceSecAtom,
} from "@linky-fit/linky-core/state/messages/readModel";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  currentNsecAtom,
  currentPubkeyAtom,
} from "@linky-fit/linky-core/state/session/session";
import { seenReceiptsEnabledAtSecAtom } from "@linky-fit/linky-core/state/shell/devicePrefs";
import { logPayStep } from "@linky-fit/linky-core/state/wallet/paymentLog";
import { useCallback, useMemo } from "react";
import { useNavigate } from "../navigation/navigate";
import { bankPaymentOfferStorage } from "../platform/bankPaymentOfferStorage";
import { useInboxToastRoute } from "../proxy/openOffer";
import { useProxyPaymentOffers } from "../proxy/useProxyPaymentOffers";
import { useLocalNotification } from "../push/useLocalNotification";
import { useAppActive } from "../shell/useAppActive";
import { applyOnchainOperatorUpdate } from "../wallet/onchain/applyOperatorUpdate";
import { useOpenChatId, useOpenChatReadSync } from "./openChat";

export function MessagesSync({
  networkEnabled,
  muteListSynced,
}: {
  readonly networkEnabled: boolean;
  readonly muteListSynced: boolean;
}) {
  const showLocalNotification = useLocalNotification();
  const { config, kv } = useAtomValue(platformAtom);
  const currentNsec = useAtomValue(currentNsecAtom);
  const pubkey = useAtomValue(currentPubkeyAtom);
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const setStatus = useSetStatus();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { push, replace } = useNavigate();
  const hydrated = useAccountHydrated();
  const active = useAppActive();
  const conversations = useConversationsRepository();
  const contacts = useAtomValue(contactsAtom);
  const { unknownContacts } = useDisplayContacts();
  const openChatId = useOpenChatId();
  const openChatMessages = useAtomValue(chatMessagesAtom(openChatId));
  const messagesVisibleSinceSec = useAtomValue(messagesVisibleSinceSecAtom);
  const seenReceiptsEnabledAtSec = useAtomValue(seenReceiptsEnabledAtSecAtom);

  const bankOffers = useProxyPaymentOffers({
    networkEnabled,
    currentNsec,
    setStatus,
    storage: bankPaymentOfferStorage,
    t,
  });
  const inbox = useInboxMessageState({
    conversations,
    unknownSenders: useUnknownSendersRepository(),
  });
  const messagesCommands = useMessagesCommands();
  const reassign = useCallback(
    (from: string, to: string): Promise<number> =>
      messagesCommands?.reassignContactMessages(from, to) ?? Promise.resolve(0),
    [messagesCommands],
  );
  useUnknownSenderReassignment({
    contacts,
    hydrated,
    reassign,
    unknownSenders: unknownContacts,
  });
  const { setPictureByNpub } = useProfileCache();
  useUnknownSenderProfiles({
    chatMessages: openChatMessages,
    enabled: networkEnabled,
    kv,
    setNostrPictureByNpub: setPictureByNpub,
    unknownContacts,
  });
  useRestoreContactsWithUnread({ accountHydrated: hydrated, contacts });
  const onSaved = useCallback(
    (id: string) => {
      setStatus(t("contactSaved"));
      replace({ kind: "chat", id });
    },
    [replace, setStatus, t],
  );
  usePendingUnknownContactAdd({ contacts, reassign, onSaved });
  useOutboxResults(async (result) => {
    applyOutboxResult(result, {
      updateLocalNostrMessage: inbox.updateLocalNostrMessage,
      updateLocalNostrReaction: inbox.updateLocalNostrReaction,
    });
  });

  const sentReceipts = useMemo(
    () => (pubkey ? kvSentSeenReceipts(kv, pubkey) : undefined),
    [kv, pubkey],
  );
  const peerSeen = usePeerSeenWindows({
    contacts,
    conversations,
    sentReceipts,
  });
  const route = useMemo(
    () =>
      openChatId === null ? { kind: "none" } : { kind: "chat", id: openChatId },
    [openChatId],
  );
  const isAppVisible = useCallback(() => active, [active]);
  const toastRoute = useInboxToastRoute();

  const onchainTransfers = useOnchainTransfersRepository();
  const onchainNotif = useLatest({
    formatDisplayedAmountText,
    isAppVisible,
    maybeShowPwaNotification: showLocalNotification,
    openOnchainTransfer: (id: OnchainTransferId) =>
      push({ kind: "onchainTransfer", id }),
    pushToast,
    route: toastRoute,
    t,
  });
  const operator = config.onchainOperator?.pubkey ?? null;
  const applyAppMessage = useCallback(
    (event: AppMessageReceived, delivery: InboxDelivery) =>
      applyOnchainOperatorUpdate(event, {
        operator,
        transfers: onchainTransfers,
        onUpdated: (update, transfer) => {
          if (delivery === "live")
            notifyOnchainTransferUpdate(update, transfer, onchainNotif.current);
        },
      }),
    [onchainNotif, onchainTransfers, operator],
  );
  const onOpenInboxMessageToast = useCallback(
    ({ contactId }: { contactId: string }) =>
      push({ kind: "chat", id: contactId }),
    [push],
  );

  useLinkstrInboxSync({
    ...inbox,
    ...peerSeen,
    applyAppMessage,
    applyBankPaymentOfferSnapshot: bankOffers.applyBankPaymentOfferSnapshot,
    contacts,
    currentNsec,
    enabled: networkEnabled && muteListSynced,
    formatDisplayedAmountText,
    isAppVisible,
    kv,
    logPayStep,
    maybeShowPwaNotification: showLocalNotification,
    messagesVisibleSinceSec,
    onOpenInboxMessageToast,
    pushToast,
    route: toastRoute,
    t,
  });

  const selectedContact = useMemo(
    () =>
      openChatId === null
        ? null
        : (contacts.find((c) => c.id === openChatId) ?? null),
    [contacts, openChatId],
  );
  useOpenChatReadSync({
    chatMessages: openChatMessages,
    conversations,
    documentVisible: active,
    hydrated,
    route,
    seenReceiptsEnabledAtSec,
    selectedContact,
    sentReceipts,
  });
  return null;
}
