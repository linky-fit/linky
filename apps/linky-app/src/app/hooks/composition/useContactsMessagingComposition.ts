import { browserAvatarCache } from "../../../profileCache";
import { localStorageKv, withTabLock } from "../../../utils/storage";
import type { AppMessageReceived, InboxDelivery } from "@linky-fit/linkstr";
import type {
  ContactsRepository,
  ConversationsRepository,
  OnchainTransferId,
} from "@linky-fit/linksync";
import { decodeNpub } from "@linky-fit/linkstr";
import { useAtomValue, useOutboxResults } from "@linky-fit/linkstr-react";
import React, { useMemo } from "react";
import { useLinkstrInspectorBridge } from "../../../devtools/inspector/useLinkstrInspectorBridge";
import { useDeferredOnlineReady } from "../../../hooks/useDeferredOnlineReady";
import { useDocumentVisible } from "../../../hooks/useDocumentVisible";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useOnline } from "../../../hooks/useOnline";
import { useOfflinePaymentQueueDrain } from "@linky-fit/linky-core/react/migrations/useOfflinePaymentQueueDrain";
import { navigateTo, useRouting } from "../../../hooks/useRouting";
import {
  isStatusFilterValue,
  parseStatusFilterValue,
} from "@linky-fit/linky-core/lib/nostrStatus";
import { releaseAllAvatarObjectUrls } from "../../../profileCache";
import { NO_GROUP_FILTER } from "@linky-fit/linky-core/utils/constants";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { setStoredPushContactNames } from "@linky-fit/linky/platform/pushContactNamesStorage.web";
import { onchainOperator } from "../../lib/configuredOnchainOperator";
import {
  contactsOnboardingHasBackedUpKeysAtom,
  contactsOnboardingHasPaidAtom,
  contactsOnboardingHasSupportedAtom,
} from "@linky-fit/linky-core/state/contacts/onboarding";
import { bankPaymentOfferMessagesAtom } from "@linky-fit/linky-core/state/messages/bankOffers";
import { messagesVisibleSinceSecAtom } from "@linky-fit/linky-core/state/messages/readModel";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { seenReceiptsEnabledAtSecAtom } from "@linky-fit/linky-core/state/shell/devicePrefs";
import type { PaymentLogData } from "@linky-fit/linky-core/types/appTypes";
import { useContactEditorParams } from "../contacts/contactsNavigation";
import {
  useContactEditor,
  useContactEditorWatchers,
} from "@linky-fit/linky-core/react/contacts/useContactEditor";
import { useOpenNewContactPage } from "../contacts/useContactActions";
import { useChatContact } from "../contacts/useRouteContacts";
import {
  useDisplayContacts,
  useProxyPaymentCurrenciesOf,
  type DisplayContact,
} from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useProfileCache } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useSaveNpubContact } from "../contacts/useSaveNpubContact";
import { useSharedProfileLink } from "../contacts/useSharedProfileLink";
import { statusFilterSummary } from "../contacts/useContactsList";
import { useChatScroll } from "../messages/chatScroll";
import {
  applyOutboxResult,
  type OutboxFailureLog,
} from "@linky-fit/linky-core/lib/outboxResults";
import {
  usePendingUnknownContactAdd,
  useRestoreContactsWithUnread,
} from "@linky-fit/linky-core/react/messages/useContactRestore";
import { usePeerSeenWindows } from "@linky-fit/linky-core/react/messages/usePeerSeenWindows";
import { useUnknownSenderProfiles } from "@linky-fit/linky-core/react/messages/useUnknownSenderProfiles";
import { appendPushDebugLog } from "@linky-fit/linky/platform/pushDebugLog.web";
import { applyOnchainTransferAppMessage } from "@linky-fit/linky-core/lib/onchainTransferInbox";
import { notifyOnchainTransferUpdate } from "@linky-fit/linky-core/lib/onchainTransferNotifications";
import {
  useChatSend,
  useResetChatContexts,
  useSetChatDraftOf,
  withChatOffers,
} from "../messages/useChat";
import { useChatReadCursorSync } from "@linky-fit/linky-core/react/messages/useChatReadCursorSync";
import { useChatSeenReceiptSync } from "@linky-fit/linky-core/react/messages/useChatSeenReceiptSync";
import { useLinkstrInboxSync } from "@linky-fit/linky-core/react/messages/useLinkstrInboxSync";
import { useMessagesCommands } from "@linky-fit/linky-core/react/messages/useMessagesCommands";
import { useMuteListSync } from "@linky-fit/linky-core/react/useMuteListSync";
import { useUnknownSenderReassignment } from "@linky-fit/linky-core/react/messages/useUnknownSenderReassignment";
import { useBankPaymentOffers } from "@linky-fit/linky-core/react/messages/useBankPaymentOffers";
import { webBankPaymentOfferStorage } from "@linky-fit/linky/platform/browserBankPaymentOfferStorage.web";
import { useContactsDomain } from "../useContactsDomain";
import { useFeedbackContactWatcher } from "../useFeedbackContact";
import { useLinkstrConfigSync } from "../useLinkstrConfigSync";
import { useLinkstrProfileSync } from "@linky-fit/linky-core/react/useLinkstrProfileSync";
import {
  useAccountHydrated,
  useOnchainTransfersRepository,
  useUnknownSendersRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { useMessagesDomain } from "../useMessagesDomain";
import { useOnchainTransfersShown } from "../useOnchainTransfers";
import { usePushRegistrationLifecycle } from "@linky-fit/linky/platform/usePushRegistrationLifecycle.web";
import { isNativePlatform } from "../../../platform/runtime";
import { useRelayDomain } from "@linky-fit/linky-core/react/settings/useRelayDomain";
import { useIdentityOwnersComposition } from "./useIdentityOwnersComposition";
import type { Translate } from "@linky-fit/linky-core/i18n/index";
import type { PushToastOptions } from "../../../hooks/useToasts";
import { envEvoluServerUrls, envNostrRelays } from "../../../platform/buildEnv";

const openNostrRelays = () => navigateTo({ route: "nostrRelays" });

// Dev and e2e builds point at local services and never fetch the recommendation.
const USES_ENV_RELAYS = Boolean(envNostrRelays || envEvoluServerUrls);

const loadPushNotifications = () => import("../../../utils/pushNotifications");

export type { DisplayContact };

const logJobFailed = (failure: OutboxFailureLog) =>
  appendPushDebugLog("client", "outbox job failed", failure);

type IdentityOwnersCompositionResult = ReturnType<
  typeof useIdentityOwnersComposition
>;

interface UseContactsMessagingCompositionParams {
  appOwnerId: IdentityOwnersCompositionResult["appOwnerId"];
  contactsRepository: ContactsRepository;
  conversationsRepository: ConversationsRepository;
  currentNpub: string | null;
  currentNsec: string | null;
  formatDisplayedAmountText: (amountSat: number) => string;
  isSeedLogin: boolean;
  logPayStep: (step: string, data?: PaymentLogData) => void;
  maybeShowPwaNotification: (
    title: string,
    body: string,
    tag?: string,
  ) => Promise<void>;
  pushToast: (message: string, options?: PushToastOptions) => void;
  route: ReturnType<typeof useRouting>;
  /** Receipts-enabled baseline; null means "send read receipts" is off. */
  setStatus: React.Dispatch<React.SetStateAction<string | null>>;
  syncedNostrIdentityMatchesLocal: boolean;
  t: Translate;
}

/**
 * The people watchers: Nostr inbox, profile and mute-list sync, read
 * cursors and receipts, proxy payment offers, and the contact list's
 * filters. Screens read contacts, messages and drafts from the state atoms.
 */
export const useContactsMessagingComposition = ({
  appOwnerId,
  contactsRepository,
  conversationsRepository,
  currentNpub,
  currentNsec,
  formatDisplayedAmountText,
  isSeedLogin,
  logPayStep,
  maybeShowPwaNotification,
  pushToast,
  route,
  setStatus,
  syncedNostrIdentityMatchesLocal,
  t,
}: UseContactsMessagingCompositionParams) => {
  const contactsOnboardingHasPaid = useAtomValue(contactsOnboardingHasPaidAtom);
  const contactsOnboardingHasSupported = useAtomValue(
    contactsOnboardingHasSupportedAtom,
  );
  const contactsOnboardingHasBackedUpKeys = useAtomValue(
    contactsOnboardingHasBackedUpKeysAtom,
  );

  const chatOwnPubkeyHex = useAtomValue(currentPubkeyAtom);

  const {
    cache: {
      metadataByNpub: nostrMetadataByNpub,
      pictureByNpub: nostrPictureByNpub,
      statusByNpub: nostrStatusByNpub,
    },
    reset: resetProfileCache,
    setMetadataByNpub: setNostrMetadataByNpub,
    setPictureByNpub: setNostrPictureByNpub,
    setStatusByNpub: setNostrStatusByNpub,
  } = useProfileCache();

  // The cached avatar object URLs are revoked here, so no entry may keep one.
  React.useEffect(() => {
    return () => {
      releaseAllAvatarObjectUrls();
      resetProfileCache();
    };
  }, [currentNsec, resetProfileCache]);

  const setChatDraftOf = useSetChatDraftOf();
  const resetChatContexts = useResetChatContexts();

  const autoAcceptedChatMessageIdsRef = React.useRef<Set<string>>(new Set());

  const activeChatRouteId = route.kind === "chat" ? route.id : "";

  React.useEffect(() => {
    if (route.kind === "chat") return;
    resetChatContexts();
  }, [resetChatContexts, route.kind]);

  React.useEffect(() => {
    if (!activeChatRouteId) return;
    resetChatContexts();
  }, [activeChatRouteId, resetChatContexts]);

  const {
    chatDidInitialScrollForContactRef,
    chatForceScrollToBottomRef,
    chatLastMessageCountRef,
    chatMessageElByIdRef,
    chatMessagesRef,
    chatScrollTargetIdRef,
    triggerChatScrollToBottom,
  } = useChatScroll();

  const accountHydrated = useAccountHydrated();
  const messagesCommands = useMessagesCommands();
  const reassignContactMessages = React.useCallback(
    (fromContactId: string, toContactId: string): Promise<number> =>
      messagesCommands?.reassignContactMessages(fromContactId, toContactId) ??
      Promise.resolve(0),
    [messagesCommands],
  );

  const { activeGroup, contacts, selectedContact, setActiveGroup } =
    useContactsDomain({
      accountHydrated,
      contacts: contactsRepository,
      noGroupFilterValue: NO_GROUP_FILTER,
      route,
    });

  const contactsLatestRef = useLatest(contacts);

  React.useEffect(() => {
    const records = [];

    for (const contact of contacts) {
      const name = (contact.name ?? "").trim();
      const npub = normalizeNpubIdentifier(contact.npub ?? "");
      if (!name || !npub) continue;

      const pubkey = decodeNpub(npub);
      if (!pubkey) continue;
      records.push({
        name,
        npub,
        pubkey,
        nameSetByUser: contact.nameSetByUser === true,
      });
    }

    void setStoredPushContactNames(records);
  }, [contacts]);

  const unknownSendersRepository = useUnknownSendersRepository();
  const {
    appendLocalNostrMessage,
    appendLocalNostrReaction,
    chatMessages,
    latestMessages,
    nostrMessagesLocal,
    nostrMessagesRecent,
    knownReactionKeysRef,
    markLocalNostrMessageDeleted,
    nostrReactionsLocal,
    softDeleteLocalNostrReactionsByWrapIds,
    storeRetractedReaction,
    updateLocalNostrMessage,
    updateLocalNostrReaction,
    writtenOf,
  } = useMessagesDomain({
    appOwnerId,
    chatForceScrollToBottomRef,
    chatMessagesRef,
    conversations: conversationsRepository,
    hydrated: accountHydrated,
    route,
    unknownSenders: unknownSendersRepository,
  });
  // removal gate in app/migrations/AGENTS.md
  useOfflinePaymentQueueDrain({
    appOwnerId,
    failedNotice: `${t("payFailed")}: ${t("payNetworkError")}`,
    hydrated: accountHydrated,
    kv: localStorageKv,
    updateLocalNostrMessage,
    withTabLock,
  });

  // Passive Nostr work waits for hydration, with no timeout, and for the
  // synced identity it settles: a seed login with none synced keeps its own.
  const online = useOnline();
  const nostrBootstrapReady =
    online &&
    Boolean(currentNsec) &&
    accountHydrated &&
    (!isSeedLogin || syncedNostrIdentityMatchesLocal);
  const deferredOnlineReady = useDeferredOnlineReady();
  const canRunNostrNetworkWork = deferredOnlineReady && nostrBootstrapReady;
  const { muteListSynced } = useMuteListSync({
    enabled: nostrBootstrapReady,
    pubkey: chatOwnPubkeyHex,
  });

  usePushRegistrationLifecycle({
    currentNsec,
    enabled: deferredOnlineReady,
    isNative: isNativePlatform(),
    loadPush: loadPushNotifications,
  });

  const { relayUrls } = useRelayDomain({
    currentNpub,
    currentNsec,
    networkEnabled: canRunNostrNetworkWork,
    selectedRelayUrl:
      route.kind === "nostrRelay" ? route.id.trim() || null : null,
    openRelays: openNostrRelays,
    usesEnvRelays: USES_ENV_RELAYS,
    setStatus,
    t,
  });

  useLinkstrConfigSync({ nostrFetchRelays: relayUrls });
  useLinkstrInspectorBridge();

  useLinkstrProfileSync({
    avatarCache: browserAvatarCache,
    kv: localStorageKv,
    contacts,
    contactsRepository,
    currentNpub,
    enabled: nostrBootstrapReady,
    routeKind: route.kind,
    setNostrMetadataByNpub,
    setNostrPictureByNpub,
    setNostrStatusByNpub,
  });

  const {
    applyBankPaymentOfferSnapshot,
    getBankPaymentOfferForSettlement,
    isBankPaymentOfferCanceled,
    respondToBankPaymentOfferWithGroupState,
  } = useBankPaymentOffers({
    currentNsec,
    setStatus,
    storage: webBankPaymentOfferStorage,
    t,
  });
  const bankPaymentOfferMessages = useAtomValue(bankPaymentOfferMessagesAtom);
  const chatMessagesWithBankPaymentOffers = React.useMemo(
    () => withChatOffers(route, chatMessages, bankPaymentOfferMessages),
    [bankPaymentOfferMessages, chatMessages, route],
  );

  const saveNpubContact = useSaveNpubContact();

  useSharedProfileLink({
    accountHydrated,
    contacts,
    contactsRepository,
    currentNpub,
    saveNpubContact,
    setChatDraftOf,
    t,
  });

  const { displayContacts, unknownContacts } = useDisplayContacts();
  const proxyPaymentCurrenciesOf = useProxyPaymentCurrenciesOf();

  useUnknownSenderReassignment({
    contacts,
    hydrated: accountHydrated,
    reassign: reassignContactMessages,
    unknownSenders: unknownContacts,
  });

  useUnknownSenderProfiles({
    chatMessages,
    enabled: nostrBootstrapReady,
    kv: localStorageKv,
    setNostrPictureByNpub,
    unknownContacts,
  });

  const selectedChatContact = useChatContact(route);

  const { statusFilterCurrencies } = React.useMemo(
    () => statusFilterSummary(displayContacts, proxyPaymentCurrenciesOf),
    [displayContacts, proxyPaymentCurrenciesOf],
  );

  React.useEffect(() => {
    if (!isStatusFilterValue(activeGroup)) return;

    const selectedCurrency = parseStatusFilterValue(activeGroup);
    if (!selectedCurrency) {
      setActiveGroup(null);
      return;
    }

    if (!statusFilterCurrencies.includes(selectedCurrency)) {
      setActiveGroup(null);
    }
  }, [activeGroup, setActiveGroup, statusFilterCurrencies]);

  const messagesVisibleSinceSec = useAtomValue(messagesVisibleSinceSecAtom);
  const seenReceiptsEnabledAtSec = useAtomValue(seenReceiptsEnabledAtSecAtom);

  const contactEditorParams = useContactEditorParams(route);
  useContactEditorWatchers(contactEditorParams);
  const { addNewContactFromIdentifier } = useContactEditor(contactEditorParams);

  const openNewContactPage = useOpenNewContactPage();

  useOutboxResults(async (result) => {
    applyOutboxResult(result, {
      updateLocalNostrMessage,
      updateLocalNostrReaction,
      logJobFailed,
    });
  });

  const contactsOnboardingHasSentMessage = useMemo(() => {
    return nostrMessagesRecent.some((m) => m.direction === "out");
  }, [nostrMessagesRecent]);

  useFeedbackContactWatcher(contacts);

  useRestoreContactsWithUnread({ accountHydrated, contacts });

  const onUnknownContactSaved = React.useCallback(
    (contactId: string) => {
      setStatus(t("contactSaved"));
      navigateTo({ route: "chat", id: contactId });
    },
    [setStatus, t],
  );
  usePendingUnknownContactAdd({
    contacts,
    reassign: reassignContactMessages,
    onSaved: onUnknownContactSaved,
  });

  const { sendChatMessage } = useChatSend(
    route,
    route.kind === "chat" || route.kind === "bankPaymentOffer"
      ? selectedChatContact
      : selectedContact,
  );

  const openInboxMessageToast = React.useCallback(
    (params: { contactId: string; messageId?: string }) => {
      const contactId = params.contactId.trim();
      if (!contactId) return;
      const messageId = (params.messageId ?? "").trim();

      navigateTo({ route: "chat", id: contactId });
      triggerChatScrollToBottom(messageId || undefined);
    },
    [triggerChatScrollToBottom],
  );

  const {
    advanceContactPeerSeen,
    getPeerSeenWindow,
    recordSentSeenReceipt,
    sentUpToSecByPubkeyRef: peerSeenSentUpToSecByPubkeyRef,
  } = usePeerSeenWindows({ contacts, conversations: conversationsRepository });

  const onchainTransfersRepository = useOnchainTransfersRepository();
  const openOnchainTransfer = React.useCallback(
    (id: OnchainTransferId) => navigateTo({ route: "onchainTransfer", id }),
    [],
  );
  const onchainTransfersShown = useOnchainTransfersShown();
  const onchainTransferNotificationsRef = useLatest(
    onchainTransfersShown
      ? {
          formatDisplayedAmountText,
          maybeShowPwaNotification,
          openOnchainTransfer,
          pushToast,
          route,
          t,
        }
      : null,
  );
  const applyAppMessage = React.useCallback(
    (event: AppMessageReceived, delivery: InboxDelivery) =>
      applyOnchainTransferAppMessage(event, {
        operator: onchainOperator?.pubkey ?? null,
        transfers: onchainTransfersRepository,
        onUpdated: (update, transfer) => {
          const notifications = onchainTransferNotificationsRef.current;
          if (delivery === "live" && notifications !== null) {
            notifyOnchainTransferUpdate(update, transfer, notifications);
          }
        },
      }),
    [onchainTransferNotificationsRef, onchainTransfersRepository],
  );

  const dispatchInboxEvent = useLinkstrInboxSync({
    kv: localStorageKv,
    advanceContactPeerSeen,
    appendLocalNostrMessage,
    appendLocalNostrReaction,
    applyAppMessage,
    applyBankPaymentOfferSnapshot,
    contacts,
    currentNsec,
    enabled: nostrBootstrapReady && muteListSynced,
    formatDisplayedAmountText,
    getPeerSeenWindow,
    logPayStep,
    maybeShowPwaNotification,
    messagesVisibleSinceSec,
    latestMessages,
    nostrMessagesLocal,
    knownReactionKeysRef,
    nostrReactionsLocal,
    onOpenInboxMessageToast: openInboxMessageToast,
    pushToast,
    markLocalNostrMessageDeleted,
    recordSentSeenReceipt,
    route,
    softDeleteLocalNostrReactionsByWrapIds,
    storeRetractedReaction,
    t,
    updateLocalNostrMessage,
    updateLocalNostrReaction,
    writtenOf,
  });

  const documentVisible = useDocumentVisible();

  useChatReadCursorSync({
    chatMessages: chatMessagesWithBankPaymentOffers,
    conversations: conversationsRepository,
    documentVisible,
    hydrated: accountHydrated,
    route,
    selectedContact,
  });

  useChatSeenReceiptSync({
    chatMessages: chatMessagesWithBankPaymentOffers,
    documentVisible,
    seenReceiptsEnabledAtSec,
    route,
    selectedContact,
    sentUpToSecByPubkeyRef: peerSeenSentUpToSecByPubkeyRef,
  });

  return {
    addNewContactFromIdentifier,
    appendLocalNostrMessage,
    autoAcceptedChatMessageIdsRef,
    chatDidInitialScrollForContactRef,
    chatForceScrollToBottomRef,
    chatLastMessageCountRef,
    chatMessageElByIdRef,
    chatMessages,
    chatMessagesRef,
    chatMessagesWithBankPaymentOffers,
    chatScrollTargetIdRef,
    contacts,
    contactsLatestRef,
    contactsOnboardingHasBackedUpKeys,
    contactsOnboardingHasPaid,
    contactsOnboardingHasSentMessage,
    contactsOnboardingHasSupported,
    dispatchInboxEvent,
    getBankPaymentOfferForSettlement,
    isBankPaymentOfferCanceled,
    latestMessages,
    nostrBootstrapReady,
    nostrMessagesLocal,
    nostrMessagesRecent,
    nostrMetadataByNpub,
    nostrPictureByNpub,
    nostrStatusByNpub,
    openNewContactPage,
    respondToBankPaymentOfferWithGroupState,
    saveNpubContact,
    selectedChatContact,
    selectedContact,
    sendChatMessage,
    updateLocalNostrMessage,
  };
};
