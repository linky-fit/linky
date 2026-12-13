import type { AppMessageReceived, InboxDelivery } from "@linky-fit/linkstr";
import {
  useAtomValue as useV,
  useOutboxResults,
} from "@linky-fit/linkstr-react";
import type { OnchainTransferId } from "@linky-fit/linksync";
import * as LC from "@linky-fit/linky-core/lib/chat";
import { notifyOnchainTransferUpdate } from "@linky-fit/linky-core/lib/wallet";
import * as RC from "@linky-fit/linky-core/react/contacts";
import * as RM from "@linky-fit/linky-core/react/messages";
import * as R from "@linky-fit/linky-core/react/misc";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts";
import * as SM from "@linky-fit/linky-core/state/messages";
import * as SS from "@linky-fit/linky-core/state/session";
import { seenReceiptsEnabledAtSecAtom } from "@linky-fit/linky-core/state/shell";
import { logPayStep } from "@linky-fit/linky-core/state/wallet";
import { useCallback, useMemo } from "react";
import { useNavigate } from "../navigation/navigate";
import { bankPaymentOfferStorage } from "../platform/storage";
import { useInboxToastRoute, useProxyPaymentOffers } from "../proxy/hooks";
import { useLocalNotification } from "../push/pushPlatform";
import { applyOnchainOperatorUpdate } from "../wallet/hooks";
import * as Open from "./openChat";

export function MessagesSync(p: {
  readonly networkEnabled: boolean;
  readonly muteListSynced: boolean;
}) {
  const showNotif = useLocalNotification();
  const { config, kv } = useV(SS.platformAtom);
  const currentNsec = useV(SS.currentNsecAtom);
  const pubkey = useV(SS.currentPubkeyAtom);
  const { t } = R.useTranslation();
  const pushToast = R.usePushToast();
  const setStatus = R.useSetStatus();
  const { formatDisplayedAmountText } = R.useDisplayAmounts();
  const { push, replace } = useNavigate();
  const hydrated = R.useAccountHydrated();
  const active = Open.useAppActive();
  const conversations = R.useConversationsRepository();
  const contacts = useV(contactsAtom);
  const { unknownContacts } = RC.useDisplayContacts();
  const openChatId = Open.useOpenChatId();
  const openMsgs = useV(SM.chatMessagesAtom(openChatId));
  const messagesVisibleSinceSec = useV(SM.messagesVisibleSinceSecAtom);
  const seenReceiptsEnabledAtSec = useV(seenReceiptsEnabledAtSecAtom);
  const bankOffers = useProxyPaymentOffers({
    networkEnabled: p.networkEnabled,
    currentNsec,
    setStatus,
    storage: bankPaymentOfferStorage,
    t,
  });
  const inbox = RM.useInboxMessageState({
    conversations,
    unknownSenders: R.useUnknownSendersRepository(),
  });
  const cmds = RM.useMessagesCommands();
  const reassign = useCallback(
    (from: string, to: string) =>
      cmds?.reassignContactMessages(from, to) ?? Promise.resolve(0),
    [cmds],
  );
  RM.useUnknownSenderReassignment({
    contacts,
    hydrated,
    reassign,
    unknownSenders: unknownContacts,
  });
  RM.useUnknownSenderProfiles({
    chatMessages: openMsgs,
    enabled: p.networkEnabled,
    kv,
    setNostrPictureByNpub: RC.useProfileCache().setPictureByNpub,
    unknownContacts,
  });
  RM.useRestoreContactsWithUnread({ accountHydrated: hydrated, contacts });
  const onSaved = useCallback(
    (id: string) => {
      setStatus(t("contactSaved"));
      replace({ kind: "chat", id });
    },
    [replace, setStatus, t],
  );
  RM.usePendingUnknownContactAdd({ contacts, reassign, onSaved });
  useOutboxResults(async (result) => {
    LC.applyOutboxResult(result, {
      updateLocalNostrMessage: inbox.updateLocalNostrMessage,
      updateLocalNostrReaction: inbox.updateLocalNostrReaction,
    });
  });
  const sentReceipts = useMemo(
    () => (pubkey ? LC.kvSentSeenReceipts(kv, pubkey) : undefined),
    [kv, pubkey],
  );
  const peerSeen = RM.usePeerSeenWindows({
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
  const onchainTransfers = R.useOnchainTransfersRepository();
  const onchainNotif = R.useLatest({
    formatDisplayedAmountText,
    isAppVisible,
    maybeShowPwaNotification: showNotif,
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
  RM.useLinkstrInboxSync({
    ...inbox,
    ...peerSeen,
    applyAppMessage,
    applyBankPaymentOfferSnapshot: bankOffers.applyBankPaymentOfferSnapshot,
    contacts,
    currentNsec,
    enabled: p.networkEnabled && p.muteListSynced,
    formatDisplayedAmountText,
    isAppVisible,
    kv,
    logPayStep,
    maybeShowPwaNotification: showNotif,
    messagesVisibleSinceSec,
    onOpenInboxMessageToast,
    pushToast,
    route: toastRoute,
    t,
  });
  const selectedContact = useMemo(
    () =>
      openChatId ? (contacts.find((c) => c.id === openChatId) ?? null) : null,
    [contacts, openChatId],
  );
  Open.useOpenChatReadSync({
    chatMessages: openMsgs,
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
