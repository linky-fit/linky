import type {
  ConversationsRepository,
  UnknownSendersRepository,
} from "@linky-fit/linksync";
import { useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useInboxMessageState } from "@linky-fit/linky-core/react/messages/useInboxMessageState";
import type { Route } from "../../types/route";
import { localStorageKv } from "../../utils/storage";
import { trimString } from "@linky-fit/linky-core/utils/validation";
import {
  chatMessagesAtom,
  messageRowsAtom,
  messagesByContactAtom,
  reactionsByMessageIdAtom,
} from "@linky-fit/linky-core/state/messages/readModel";
import { useLegacyLocalMessagesImport } from "@linky-fit/linky-core/react/migrations/useLegacyLocalMessagesImport";
import { useUnknownSenderOverlayMigration } from "@linky-fit/linky-core/react/migrations/useUnknownSenderOverlayMigration";

interface UseMessagesDomainParams {
  appOwnerId: string | null;
  chatForceScrollToBottomRef: React.MutableRefObject<boolean>;
  chatMessagesRef: React.RefObject<HTMLDivElement | null>;
  conversations: ConversationsRepository;
  /** Background writes (legacy imports and migrations) wait until the account is hydrated. */
  hydrated: boolean;
  route: Route;
  unknownSenders: UnknownSendersRepository;
}

export const useMessagesDomain = ({
  appOwnerId,
  chatForceScrollToBottomRef,
  chatMessagesRef,
  conversations,
  hydrated,
  route,
  unknownSenders,
}: UseMessagesDomainParams) => {
  const activeChatRouteId =
    route.kind === "chat"
      ? route.id
      : route.kind === "bankPaymentOffer"
        ? route.chatId
        : null;
  // Null until the first read answers, so the legacy import below cannot
  // duplicate rows it has not seen yet.
  const loadedMessageRows = useAtomValue(messageRowsAtom);

  useUnknownSenderOverlayMigration({
    appOwnerId,
    hydrated,
    kv: localStorageKv,
    unknownSenders,
  });
  const inbox = useInboxMessageState({ conversations, unknownSenders });
  const { chatWrites, nostrMessagesLocal } = inbox;

  useLegacyLocalMessagesImport({
    chatWrites,
    hydrated,
    kv: localStorageKv,
    loadedMessageRows,
    nostrMessagesLocal,
  });

  const scrollActiveChatToBottom = React.useCallback(
    (contactId: string) => {
      if (
        !activeChatRouteId ||
        trimString(contactId) !== trimString(activeChatRouteId)
      )
        return;
      chatForceScrollToBottomRef.current = true;
      requestAnimationFrame(() => {
        const container = chatMessagesRef.current;
        if (container) container.scrollTop = container.scrollHeight;
      });
    },
    [activeChatRouteId, chatForceScrollToBottomRef, chatMessagesRef],
  );

  const scrollActiveChatToBottomRef = useLatest(scrollActiveChatToBottom);
  React.useEffect(
    () =>
      chatWrites.onMessageAppended((contactId) =>
        scrollActiveChatToBottomRef.current(contactId),
      ),
    [chatWrites, scrollActiveChatToBottomRef],
  );

  const { lastMessageByContactId, recentMessages: nostrMessagesRecent } =
    useAtomValue(messagesByContactAtom);
  const reactionsByMessageId = useAtomValue(reactionsByMessageIdAtom);
  const chatMessages = useAtomValue(chatMessagesAtom(activeChatRouteId));

  return {
    appendLocalNostrMessage: inbox.appendLocalNostrMessage,
    appendLocalNostrReaction: inbox.appendLocalNostrReaction,
    chatMessages,
    lastMessageByContactId,
    latestMessages: inbox.latestMessages,
    nostrMessagesLocal,
    nostrMessagesRecent,
    knownReactionKeysRef: inbox.knownReactionKeysRef,
    markLocalNostrMessageDeleted: inbox.markLocalNostrMessageDeleted,
    nostrReactionsLocal: inbox.nostrReactionsLocal,
    reactionsByMessageId,
    removeLocalNostrMessagesByContactId:
      inbox.removeLocalNostrMessagesByContactId,
    softDeleteLocalNostrReaction: inbox.softDeleteLocalNostrReaction,
    softDeleteLocalNostrReactionsByWrapIds:
      inbox.softDeleteLocalNostrReactionsByWrapIds,
    storeRetractedReaction: inbox.storeRetractedReaction,
    updateLocalNostrMessage: inbox.updateLocalNostrMessage,
    updateLocalNostrReaction: inbox.updateLocalNostrReaction,
    writtenOf: inbox.writtenOf,
  };
};
