import { isPubkey, isRumorId } from "@linky-fit/linkstr";
import {
  ContactId,
  createId,
  directConversationIdFor,
  MessageId,
  nostrReactionIdFor,
  ReactionId,
  RowNotFound,
  type ConversationsRepository,
  type UnknownSendersRepository,
} from "@linky-fit/linksync";
import { RegistryContext, useAtomSuspense } from "@linky-fit/linkstr-react";
import { Effect } from "effect";
import React from "react";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import {
  makeLocalId,
  trimString,
} from "@linky-fit/linky-core/utils/validation";
import { DELETED_MESSAGE_CONTENT } from "@linky-fit/linky-core/lib/deletedMessage";
import {
  allWrites,
  NO_WRITE,
  type WriteOutcome,
} from "@linky-fit/linky-core/lib/storeWrite";
import { chatWritesAtom } from "@linky-fit/linky-core/state/messages/chatWrites";
import {
  contactMessagesAtom,
  localReactionsAtom,
} from "@linky-fit/linky-core/state/messages/readModel";
import type {
  AppendedRow,
  AppendLocalNostrReaction,
  LocalNostrMessage,
  UpdateLocalNostrReaction,
} from "@linky-fit/linky-core/types/appTypes";
import {
  isUnknownContactId,
  readUnknownContactIdPubkey,
} from "@linky-fit/linky-core/lib/contactIdentity";
import {
  toReactionPatch,
  toReactionWriteRow,
} from "@linky-fit/linky-core/lib/messageRows";
import { buildReactionUpdate } from "@linky-fit/linky-core/lib/messageUpdates";

const NOT_APPENDED: AppendedRow = { id: "", written: NO_WRITE };

const toText = (value: unknown): string =>
  typeof value === "string" ? value : "";

const parseContactId = (value: string): ContactId | null => {
  const result = ContactId.fromUnknown(value);
  return result.ok ? result.value : null;
};

const parseMessageId = (value: string): MessageId | null => {
  const result = MessageId.fromUnknown(value);
  return result.ok ? result.value : null;
};

const parseReactionId = (value: string): ReactionId | null => {
  const result = ReactionId.fromUnknown(value);
  return result.ok ? result.value : null;
};

/** Reaction writes and message removals, queued with the other message writes. */
export const useMessageWrites = ({
  conversations,
  unknownSenders,
}: {
  readonly conversations: ConversationsRepository;
  readonly unknownSenders: UnknownSendersRepository;
}) => {
  const chatWrites = useAtomSuspense(chatWritesAtom).value;
  const write = chatWrites.queueWrite;
  // Read at call time, so screens that only write do not rerender on every message.
  const registry = React.useContext(RegistryContext);

  const removeNostrReaction = React.useCallback(
    (id: string): Promise<WriteOutcome> => {
      const reactionId = parseReactionId(id);
      return reactionId
        ? write("reaction removal", conversations.reactions.remove(reactionId))
        : NO_WRITE;
    },
    [conversations, write],
  );

  const appendLocalNostrReaction = React.useCallback<AppendLocalNostrReaction>(
    (reaction) => {
      const messageId = trimString(reaction.messageId);
      const reactorPubkey = trimString(reaction.reactorPubkey);
      const emoji = toText(reaction.emoji).trim();
      if (!messageId || !reactorPubkey || !emoji) return NOT_APPENDED;
      const wrapId = trimString(reaction.wrapId);
      const clientId = trimString(reaction.clientId);

      const existing = registry.get(localReactionsAtom).find((current) => {
        if (clientId && trimString(current.clientId) === clientId) return true;
        if (wrapId && trimString(current.wrapId) === wrapId) return true;
        return (
          trimString(current.messageId) === messageId &&
          trimString(current.reactorPubkey) === reactorPubkey &&
          trimString(current.emoji) === emoji &&
          current.createdAtSec === reaction.createdAtSec
        );
      });
      if (existing) return { id: trimString(existing.id), written: NO_WRITE };

      // A reaction belongs to the conversation of the message it targets.
      const target = chatWrites
        .latestMessages()
        .find((message) => trimString(message.rumorId) === messageId);
      const contactId = target ? parseContactId(target.contactId) : null;
      if (!contactId) return NOT_APPENDED;
      const id =
        isRumorId(wrapId) && isPubkey(reactorPubkey)
          ? nostrReactionIdFor(wrapId, reactorPubkey)
          : createId<"Reaction">();
      const row = toReactionWriteRow(
        id,
        directConversationIdFor(contactId),
        reaction,
        wrapId || `pending:${makeLocalId()}`,
      );
      if (!row) return NOT_APPENDED;
      return {
        id,
        written: write(
          "reaction",
          Effect.flatMap(conversations.ensureDirect(contactId), () =>
            conversations.reactions.insertIfAbsent(row),
          ),
        ),
      };
    },
    [chatWrites, conversations, registry, write],
  );

  const updateLocalNostrReaction = React.useCallback<UpdateLocalNostrReaction>(
    (id, updates) => {
      const reactionId = parseReactionId(trimString(id));
      if (!reactionId) return NO_WRITE;
      return write(
        "reaction update",
        Effect.gen(function* () {
          const current = yield* conversations.reactions.byId(reactionId);
          if (current === null)
            return yield* new RowNotFound({
              scope: "messages",
              table: "reaction",
              id: reactionId,
            });
          const payload = buildReactionUpdate(reactionId, updates, current);
          if (payload === null) return;
          yield* conversations.reactions.update(
            reactionId,
            toReactionPatch(payload),
          );
        }),
      );
    },
    [conversations, write],
  );

  // A deleted message stays as a placeholder: the text and the reactions
  // that point at it (by rumor id) go, the row and its place in the chat stay.
  const markLocalNostrMessageDeleted = React.useCallback(
    (message: LocalNostrMessage): Promise<WriteOutcome> => {
      const messageId = parseMessageId(message.id);
      if (!messageId) return NO_WRITE;
      const patch = {
        content: DELETED_MESSAGE_CONTENT,
        deletedAtSec: nowSeconds(),
        originalContent: null,
        replyToContent: null,
      };
      const writes = [
        write(
          "message deletion",
          isUnknownContactId(message.contactId)
            ? unknownSenders.update(messageId, patch)
            : conversations.messages.update(messageId, patch),
        ),
      ];
      const rumorId = trimString(message.rumorId);
      if (rumorId) {
        for (const reaction of registry.get(localReactionsAtom)) {
          if (trimString(reaction.messageId) !== rumorId) continue;
          writes.push(removeNostrReaction(reaction.id));
        }
      }
      return allWrites(writes);
    },
    [conversations, registry, removeNostrReaction, unknownSenders, write],
  );

  const softDeleteLocalNostrReaction = React.useCallback(
    (id: string) => {
      const normalizedId = trimString(id);
      if (normalizedId) void removeNostrReaction(normalizedId);
    },
    [removeNostrReaction],
  );

  const removeLocalNostrMessagesByContactId = React.useCallback(
    (contactId: string) => {
      const normalizedContactId = trimString(contactId);
      if (!normalizedContactId) return;
      const unknownPubkey = readUnknownContactIdPubkey(normalizedContactId);
      if (unknownPubkey) {
        void write(
          "unknown sender removal",
          Effect.flatMap(
            unknownSenders.removeSender(unknownPubkey),
            (removed) =>
              Effect.sync(() =>
                reportAppLog({
                  tag: "unknownSenders.removed",
                  summary: `Removed ${removed} messages of an unknown sender`,
                  links: { pubkey: unknownPubkey },
                  payload: { removed },
                }),
              ),
          ),
        );
        return;
      }
      for (const message of registry.get(contactMessagesAtom)) {
        if (trimString(message.contactId) !== normalizedContactId) continue;
        const messageId = parseMessageId(message.id);
        if (messageId)
          void write(
            "message removal",
            conversations.messages.remove(messageId),
          );
      }
    },
    [conversations, registry, unknownSenders, write],
  );

  return {
    appendLocalNostrReaction,
    markLocalNostrMessageDeleted,
    removeLocalNostrMessagesByContactId,
    removeNostrReaction,
    softDeleteLocalNostrReaction,
    updateLocalNostrReaction,
  };
};
