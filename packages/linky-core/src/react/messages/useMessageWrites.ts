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
  type ReactionRecord,
  type UnknownSendersRepository,
} from "@linky-fit/linksync";
import { RegistryContext, useAtomSuspense } from "@linky-fit/linkstr-react";
import { Effect } from "effect";
import React from "react";
import { reportAppLog } from "../../inspector/appLog";
import { nowSeconds } from "../../utils/time";
import { makeLocalId, trimString } from "../../utils/validation";
import { DELETED_MESSAGE_CONTENT } from "../../lib/deletedMessage";
import { allWrites, NO_WRITE, type WriteOutcome } from "../../lib/storeWrite";
import { chatWritesAtom } from "../../state/messages/chatWrites";
import {
  contactMessagesAtom,
  localReactionsAtom,
} from "../../state/messages/readModel";
import type {
  AppendedRow,
  AppendLocalNostrReaction,
  LocalNostrMessage,
  LocalNostrReaction,
  UpdateLocalNostrReaction,
} from "../../types/appTypes";
import {
  isUnknownContactId,
  readUnknownContactIdPubkey,
} from "../../lib/contactIdentity";
import {
  toLocalNostrReaction,
  toReactionPatch,
  toReactionWriteRow,
} from "../../lib/messageRows";
import { buildReactionUpdate } from "../../lib/messageUpdates";

export interface ReactionsByAuthor {
  readonly removed: readonly LocalNostrReaction[];
  readonly standing: readonly LocalNostrReaction[];
}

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
        return !!wrapId && trimString(current.wrapId) === wrapId;
      });
      if (existing) return { id: trimString(existing.id), written: NO_WRITE };

      // A reaction belongs to the conversation of the message it targets.
      const target = chatWrites
        .latestMessagesWithIds([messageId])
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

  /** Someone's reactions to a message as the store holds them now, which the last render may not show yet. */
  const readStoredReactions = React.useCallback(
    (messageId: string, reactorPubkey: string): Promise<ReactionsByAuthor> =>
      Effect.runPromise(
        Effect.gen(function* () {
          const byAuthor = (rows: readonly ReactionRecord[]) =>
            rows.filter((row) => row.reactorPubkey === reactorPubkey);
          const onMessage = (rows: readonly ReactionRecord[]) =>
            rows
              .filter((row) => row.messageId === messageId)
              .flatMap((row) => toLocalNostrReaction(row) ?? []);
          const removedRows = byAuthor(yield* conversations.removedReactions);
          // A removal stored before its reaction arrived names only the wrap, not the message.
          const removedWraps = new Set(removedRows.map((row) => row.wrapId));
          const removed = onMessage(removedRows);
          const standing = onMessage(
            byAuthor(yield* conversations.reactions.all).filter(
              (row) => !removedWraps.has(row.wrapId),
            ),
          );
          return { removed, standing };
        }),
      ),
    [conversations],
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
  const deleteMessageWrites = React.useCallback(
    (message: LocalNostrMessage) => {
      const messageId = parseMessageId(message.id);
      if (!messageId) return { placeholder: NO_WRITE, reactions: [] };
      const patch = {
        content: DELETED_MESSAGE_CONTENT,
        deletedAtSec: nowSeconds(),
        originalContent: null,
        replyToContent: null,
      };
      const placeholder = write(
        "message deletion",
        isUnknownContactId(message.contactId)
          ? unknownSenders.update(messageId, patch)
          : conversations.messages.update(messageId, patch),
      );
      const rumorId = trimString(message.rumorId);
      const reactions = rumorId
        ? registry
            .get(localReactionsAtom)
            .filter((reaction) => trimString(reaction.messageId) === rumorId)
            .map((reaction) => removeNostrReaction(reaction.id))
        : [];
      return { placeholder, reactions };
    },
    [conversations, registry, removeNostrReaction, unknownSenders, write],
  );
  const markLocalNostrMessageDeleted = React.useCallback(
    (message: LocalNostrMessage): Promise<WriteOutcome> => {
      const { placeholder, reactions } = deleteMessageWrites(message);
      return allWrites([placeholder, ...reactions]);
    },
    [deleteMessageWrites],
  );
  /** Marks a message deleted; a reaction left behind does not count, as a placeholder shows none. */
  const showMessageDeleted = React.useCallback(
    (message: LocalNostrMessage): Promise<WriteOutcome> =>
      deleteMessageWrites(message).placeholder,
    [deleteMessageWrites],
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
    readStoredReactions,
    removeLocalNostrMessagesByContactId,
    removeNostrReaction,
    showMessageDeleted,
    updateLocalNostrReaction,
  };
};
