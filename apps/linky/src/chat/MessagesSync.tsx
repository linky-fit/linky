import { useVoiceCalls } from "../calls/calls";
import { directPublication } from "@linky-fit/linky-core/lib/messagePublications";
import { useRecordPublications } from "@linky-fit/linky-core/react/messages/useMessagePublications";
import { storeGroupMessage } from "@linky-fit/linky-core/lib/groupConversations";
import { groupMessagesRepositoryAtom } from "@linky-fit/linky-core/state/session/store";
import {
  useAtomSuspense,
  useAtomValue,
  useOutboxResults,
} from "@linky-fit/linkstr-react";
import { notifyOnchainTransferUpdate } from "@linky-fit/linky-core/lib/onchainTransferNotifications";
import { applyOutboxResult } from "@linky-fit/linky-core/lib/outboxResults";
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
import {
  useAccountHydrated,
  useConversationsRepository,
  useOnchainTransfersRepository,
  useUnknownSendersRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import {
  chatMessagesAtom,
  messagesVisibleSinceSecAtom,
} from "@linky-fit/linky-core/state/messages/readModel";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  currentNsecAtom,
  externalSignerAtom,
  currentPubkeyAtom,
} from "@linky-fit/linky-core/state/session/session";
import { kvSentSeenReceipts } from "@linky-fit/linky-core/lib/sentSeenReceipts";
import { seenReceiptsEnabledAtSecAtom } from "@linky-fit/linky-core/state/shell/devicePrefs";
import { logPayStep } from "@linky-fit/linky-core/state/wallet/paymentLog";
import {
  voiceSignals,
  groupSeenReceipts,
  type AppMessageReceived,
  type InboxDelivery,
} from "@linky-fit/linkstr";
import type { OnchainTransferId } from "@linky-fit/linksync";
import { useCallback, useMemo } from "react";
import { useNavigate } from "../navigation/navigate";
import { subscribeAppHidden } from "../platform/appHidden";
import { bankPaymentOfferStorage } from "../platform/bankPaymentOfferStorage";
import { useInboxToastRoute } from "../proxy/openOffer";
import { applyOnchainOperatorUpdate } from "../wallet/onchain/applyOperatorUpdate";
import { useProxyPaymentOffers } from "../proxy/useProxyPaymentOffers";
import { useAppActive } from "../shell/useAppActive";
import { useGroupSeenInbox } from "./groupSeenReceipts";
import { useOpenChatId, useOpenChatReadSync } from "./openChat";
import { useLocalNotification } from "../push/useLocalNotification";

interface MessagesSyncProps {
  /** The Nostr runtime may run: hydrated, identity settled, online and in the foreground. */
  readonly networkEnabled: boolean;
  /** The block list was merged once, so the inbox can drop blocked senders. */
  readonly muteListSynced: boolean;
}

/**
 * The messaging engine: the one wrap-inbox consumer, the outbox results, read
 * cursors and seen receipts of the open conversation, unknown senders' names
 * and their move to a saved contact, contacts restored by a new message, the
 * on-chain operator's transfer updates, told by a toast when they arrive live,
 * and the proxy payment offers with their watchers (the offerer's responder,
 * the staggered sends and the expiry), which pause while the network is off
 * and until the inbox has caught up on each open.
 * The inbox runs only while `networkEnabled`; each time it turns on again the
 * subscriptions reopen from the stored cursor and replay the backfill window,
 * skipping the wraps this device already handled for good, and every handler
 * applies what is left idempotently.
 */
export function MessagesSync({
  networkEnabled,
  muteListSynced,
}: MessagesSyncProps) {
  const showLocalNotification = useLocalNotification();
  const { config, kv } = useAtomValue(platformAtom);
  const nsec = useAtomValue(currentNsecAtom);
  const pubkey = useAtomValue(currentPubkeyAtom);
  const { t } = useTranslation();
  const pushToast = usePushToast();
  const setStatus = useSetStatus();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { push, replace } = useNavigate();
  const hydrated = useAccountHydrated();
  const active = useAppActive();
  const conversations = useConversationsRepository();
  const groupMessages = useAtomSuspense(groupMessagesRepositoryAtom).value;
  const unknownSendersRepository = useUnknownSendersRepository();
  const contacts = useAtomValue(contactsAtom);
  const { unknownContacts } = useDisplayContacts();
  const openChatId = useOpenChatId();
  const openChatMessages = useAtomValue(chatMessagesAtom(openChatId));
  const messagesVisibleSinceSec = useAtomValue(messagesVisibleSinceSecAtom);
  const seenReceiptsEnabledAtSec = useAtomValue(seenReceiptsEnabledAtSecAtom);

  const bankOffers = useProxyPaymentOffers({
    networkEnabled,
    currentNsec: nsec,
    setStatus,
    storage: bankPaymentOfferStorage,
    t,
  });

  const inbox = useInboxMessageState({
    conversations,
    unknownSenders: unknownSendersRepository,
  });

  const messagesCommands = useMessagesCommands();
  const reassign = useCallback(
    (fromContactId: string, toContactId: string): Promise<number> =>
      messagesCommands?.reassignContactMessages(fromContactId, toContactId) ??
      Promise.resolve(0),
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
  const onUnknownContactSaved = useCallback(
    (contactId: string) => {
      setStatus(t("contactSaved"));
      replace({ kind: "chat", id: contactId });
    },
    [replace, setStatus, t],
  );
  usePendingUnknownContactAdd({
    contacts,
    reassign,
    onSaved: onUnknownContactSaved,
  });

  const record = useRecordPublications();
  useOutboxResults(async (result) => {
    if (
      result._tag === "OutboxJobSucceeded" &&
      (result.receipt._tag === "ChatMessageReceipt" ||
        result.receipt._tag === "ReactionReceipt")
    ) {
      record(directPublication(result.receipt));
    }
    applyOutboxResult(result, {
      updateLocalNostrMessage: inbox.updateLocalNostrMessage,
      updateLocalNostrReaction: inbox.updateLocalNostrReaction,
    });
  });

  const sentReceipts = useMemo(
    () => (pubkey === null ? undefined : kvSentSeenReceipts(kv, pubkey)),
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
  const isAppActive = useCallback(() => active, [active]);
  const toastRoute = useInboxToastRoute(active);

  const onchainTransfers = useOnchainTransfersRepository();
  const onchainNotifications = useLatest({
    formatDisplayedAmountText,
    isAppVisible: isAppActive,
    maybeShowPwaNotification: showLocalNotification,
    openOnchainTransfer: (id: OnchainTransferId) =>
      push({ kind: "onchainTransfer", id }),
    pushToast,
    route: toastRoute,
    t,
  });
  const operator = config.onchainOperator?.pubkey ?? null;
  const applyGroupSeen = useGroupSeenInbox(pubkey);
  const receiveVoice = useVoiceCalls(networkEnabled && muteListSynced);
  const applyAppMessage = useCallback(
    (event: AppMessageReceived, delivery: InboxDelivery) =>
      event.app === voiceSignals.app
        ? receiveVoice(event, delivery)
        : event.app === groupSeenReceipts.app
          ? applyGroupSeen(event)
          : applyOnchainOperatorUpdate(event, {
              operator,
              transfers: onchainTransfers,
              onUpdated: (update, transfer) => {
                if (delivery === "live")
                  notifyOnchainTransferUpdate(
                    update,
                    transfer,
                    onchainNotifications.current,
                  );
              },
            }),
    [
      receiveVoice,
      applyGroupSeen,
      onchainNotifications,
      onchainTransfers,
      operator,
    ],
  );
  const openChat = useCallback(
    ({ contactId }: { contactId: string }) =>
      push({ kind: "chat", id: contactId }),
    [push],
  );

  useLinkstrInboxSync({
    advanceContactPeerSeen: peerSeen.advanceContactPeerSeen,
    appendLocalNostrMessage: inbox.appendLocalNostrMessage,
    appendLocalNostrReaction: inbox.appendLocalNostrReaction,
    applyAppMessage,
    applyGroupMessage: (event) => storeGroupMessage(groupMessages, event),
    applyBankPaymentOfferSnapshot: bankOffers.applyBankPaymentOfferSnapshot,
    contacts,
    myPubkey: pubkey,
    connectedAtSec: useAtomValue(externalSignerAtom)?.connectedAtSec,
    enabled: networkEnabled && muteListSynced,
    formatDisplayedAmountText,
    getPeerSeenWindow: peerSeen.getPeerSeenWindow,
    isAppVisible: isAppActive,
    kv,
    knownReactionKeysRef: inbox.knownReactionKeysRef,
    latestMessages: inbox.latestMessages,
    latestMessagesWithIds: inbox.latestMessagesWithIds,
    logPayStep,
    markLocalNostrMessageDeleted: inbox.markLocalNostrMessageDeleted,
    maybeShowPwaNotification: showLocalNotification,
    messagesVisibleSinceSec,
    nostrMessagesLocal: inbox.nostrMessagesLocal,
    nostrReactionsLocal: inbox.nostrReactionsLocal,
    onOpenInboxMessageToast: openChat,
    pushToast,
    recordSentSeenReceipt: peerSeen.recordSentSeenReceipt,
    route: toastRoute,
    softDeleteLocalNostrReactionsByWrapIds:
      inbox.softDeleteLocalNostrReactionsByWrapIds,
    storeRetractedReaction: inbox.storeRetractedReaction,
    subscribeAppHidden,
    t,
    updateLocalNostrMessage: inbox.updateLocalNostrMessage,
    updateLocalNostrReaction: inbox.updateLocalNostrReaction,
    writtenOf: inbox.writtenOf,
  });

  const openContact = useMemo(
    () =>
      openChatId === null
        ? null
        : (contacts.find((contact) => contact.id === openChatId) ?? null),
    [contacts, openChatId],
  );
  useOpenChatReadSync({
    chatMessages: openChatMessages,
    conversations,
    documentVisible: active,
    hydrated,
    route,
    seenReceiptsEnabledAtSec,
    selectedContact: openContact,
    sentReceipts,
  });
  return null;
}
