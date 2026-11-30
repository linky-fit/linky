import type {
  ConversationsRepository,
  UnknownSendersRepository,
} from "@linky-fit/linksync";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { Schema } from "effect";
import React from "react";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useInboxMessageState } from "@linky-fit/linky-core/react/messages/useInboxMessageState";
import type { Route } from "../../types/route";
import { LOCAL_NOSTR_MESSAGES_STORAGE_KEY_PREFIX } from "@linky-fit/linky-core/utils/constants";
import { UnknownRecord } from "@linky-fit/linky-core/utils/schema";
import {
  safeLocalStorageGet,
  safeLocalStorageGetJson,
  safeLocalStorageKeys,
  safeLocalStorageRemove,
  safeLocalStorageSet,
} from "../../utils/storage";
import { trimString } from "@linky-fit/linky-core/utils/validation";
import {
  chatMessagesAtom,
  messageRowsAtom,
  messagesByContactAtom,
  reactionsByMessageIdAtom,
} from "@linky-fit/linky-core/state/messages/readModel";
import { useUnknownSenderOverlayMigration } from "../migrations/useUnknownSenderOverlayMigration";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import {
  dedupeNostrMessagesByPriority,
  getLocalNostrMessageClientKey,
  getLocalNostrMessageRumorKey,
} from "@linky-fit/linky-core/lib/messageHelpers";
import { normalizeLegacyLocalMessage } from "@linky-fit/linky-core/lib/messageRows";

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

// removal gate in app/migrations/AGENTS.md
const MESSAGE_MIGRATION_VERSION = 1;

const toMessageStatus = (value: unknown): "pending" | "sent" =>
  trimString(value) === "pending" ? "pending" : "sent";

const migrationKeyForOwner = (ownerId: string): string =>
  `linky.messages_evolu_migrated_v${MESSAGE_MIGRATION_VERSION}:${ownerId}`;

const LEGACY_MESSAGES_KEY_PREFIX = `${LOCAL_NOSTR_MESSAGES_STORAGE_KEY_PREFIX}.`;
const OVERLAY_KEY_INFIX = ".overlay.";

/** The pre-Evolu message stores still on this device, keyed by the owner they were written for. */
const legacyLocalMessageOwnerIds = (): string[] =>
  safeLocalStorageKeys()
    .filter(
      (key) =>
        key.startsWith(LEGACY_MESSAGES_KEY_PREFIX) &&
        !key.includes(OVERLAY_KEY_INFIX),
    )
    .map((key) => key.slice(LEGACY_MESSAGES_KEY_PREFIX.length))
    .filter(Boolean);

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

  useUnknownSenderOverlayMigration({ appOwnerId, hydrated, unknownSenders });
  const inbox = useInboxMessageState({ conversations, unknownSenders });
  const { chatWrites, nostrMessagesLocal } = inbox;

  const legacyImportDoneRef = React.useRef(false);

  React.useEffect(() => {
    if (!hydrated || loadedMessageRows === null || legacyImportDoneRef.current)
      return;
    legacyImportDoneRef.current = true;

    const existingMessages = dedupeNostrMessagesByPriority(nostrMessagesLocal);
    const seenWrapIds = new Set<string>();
    const seenClientKeys = new Set<string>();
    const seenRumorKeys = new Set<string>();
    for (const existingMessage of existingMessages) {
      const wrapId = trimString(existingMessage.wrapId);
      if (wrapId) seenWrapIds.add(wrapId);
      const clientKey = getLocalNostrMessageClientKey(existingMessage);
      if (clientKey) seenClientKeys.add(clientKey);
      const rumorKey = getLocalNostrMessageRumorKey(existingMessage);
      if (rumorKey) seenRumorKeys.add(rumorKey);
    }

    for (const ownerKey of legacyLocalMessageOwnerIds()) {
      const migrationKey = migrationKeyForOwner(ownerKey);
      const storageKey = `${LEGACY_MESSAGES_KEY_PREFIX}${ownerKey}`;
      if (safeLocalStorageGet(migrationKey) !== "1") {
        const legacyMessages = dedupeNostrMessagesByPriority(
          safeLocalStorageGetJson(storageKey, Schema.Array(UnknownRecord), [])
            .map(normalizeLegacyLocalMessage)
            .filter((message): message is LocalNostrMessage =>
              Boolean(message),
            ),
        );
        for (const legacyMessage of legacyMessages) {
          const wrapId = trimString(legacyMessage.wrapId);
          const clientKey = getLocalNostrMessageClientKey(legacyMessage);
          const rumorKey = getLocalNostrMessageRumorKey(legacyMessage);
          if (wrapId && seenWrapIds.has(wrapId)) continue;
          if (clientKey && seenClientKeys.has(clientKey)) continue;
          if (rumorKey && seenRumorKeys.has(rumorKey)) continue;
          if (
            !chatWrites.storeMessage({
              ...legacyMessage,
              status: toMessageStatus(legacyMessage.status),
            })
          )
            continue;
          if (wrapId) seenWrapIds.add(wrapId);
          if (clientKey) seenClientKeys.add(clientKey);
          if (rumorKey) seenRumorKeys.add(rumorKey);
        }
        safeLocalStorageSet(migrationKey, "1");
      }
      safeLocalStorageRemove(storageKey);
    }
  }, [chatWrites, hydrated, loadedMessageRows, nostrMessagesLocal]);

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
