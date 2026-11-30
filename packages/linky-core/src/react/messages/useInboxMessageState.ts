import type { Pubkey, RumorId } from "@linky-fit/linkstr";
import {
  nostrReactionIdFor,
  type ConversationsRepository,
  type UnknownSendersRepository,
} from "@linky-fit/linksync";
import { useAtomSuspense, useAtomValue } from "@linky-fit/linkstr-react";
import { Effect } from "effect";
import React from "react";
import { reportAppLog } from "../../inspector/appLog";
import { reactionKey, storedReactionKey } from "../../lib/reactionInbox";
import { allWrites, type WriteOutcome } from "../../lib/storeWrite";
import { chatWritesAtom } from "../../state/messages/chatWrites";
import {
  localMessagesAtom,
  localReactionsAtom,
  storedReactionsAtom,
} from "../../state/messages/readModel";
import { trimString } from "../../utils/validation";
import { useLatest } from "../useLatest";
import { useMessageWrites } from "./useMessageWrites";

interface UseInboxMessageStateParams {
  conversations: ConversationsRepository;
  unknownSenders: UnknownSendersRepository;
}

/**
 * The stored messages and reactions the wrap inbox reads, and the writes it
 * applies its events with.
 */
export const useInboxMessageState = ({
  conversations,
  unknownSenders,
}: UseInboxMessageStateParams) => {
  const nostrMessagesLocal = useAtomValue(localMessagesAtom);
  const normalizedReactionRows = useAtomValue(storedReactionsAtom);
  const nostrReactionsLocal = useAtomValue(localReactionsAtom);

  const chatWrites = useAtomSuspense(chatWritesAtom).value;
  const write = chatWrites.queueWrite;

  const {
    appendLocalNostrReaction,
    markLocalNostrMessageDeleted,
    removeLocalNostrMessagesByContactId,
    removeNostrReaction,
    softDeleteLocalNostrReaction,
    updateLocalNostrReaction,
  } = useMessageWrites({ conversations, unknownSenders });

  const knownReactionKeysRef = React.useRef<Set<string>>(new Set());
  const nostrReactionsLatestRef = useLatest(nostrReactionsLocal);

  React.useEffect(() => {
    chatWrites.syncLatestMessages(nostrMessagesLocal);
  }, [chatWrites, nostrMessagesLocal]);

  React.useEffect(() => {
    knownReactionKeysRef.current = new Set(normalizedReactionRows.seenKeys);
  }, [normalizedReactionRows]);

  const softDeleteLocalNostrReactionsByWrapIds = React.useCallback(
    (wrapIds: readonly string[]): Promise<WriteOutcome> => {
      const targetWrapIds = new Set(
        wrapIds.map((value) => trimString(value)).filter(Boolean),
      );
      const removals: Array<Promise<WriteOutcome>> = [];
      for (const reaction of nostrReactionsLatestRef.current) {
        const wrapId = trimString(reaction.wrapId);
        if (!targetWrapIds.has(wrapId)) continue;
        const key = storedReactionKey(reaction.reactorPubkey, wrapId);
        if (key !== null) knownReactionKeysRef.current.add(key);
        removals.push(removeNostrReaction(reaction.id));
      }
      return allWrites(removals);
    },
    [nostrReactionsLatestRef, removeNostrReaction],
  );

  const storeRetractedReaction = React.useCallback(
    (reactionId: RumorId, retractor: Pubkey): Promise<WriteOutcome> => {
      knownReactionKeysRef.current.add(reactionKey(retractor, reactionId));
      const id = nostrReactionIdFor(reactionId, retractor);
      const recordRemoval = Effect.tap(
        conversations.reactions.removeIfAbsent({
          id,
          reactorPubkey: retractor,
          wrapId: reactionId,
        }),
        (stored) =>
          Effect.sync(() => {
            if (!stored) return;
            reportAppLog({
              tag: "reactions.retractionStored",
              summary:
                "Stored the removal of a reaction that has not arrived yet",
              links: { rumor: reactionId, reaction: id, pubkey: retractor },
              payload: null,
            });
          }),
      );
      return write(
        "reaction retraction",
        conversations.reactions
          .remove(id)
          .pipe(Effect.catchTag("RowNotFound", () => recordRemoval)),
      );
    },
    [conversations, write],
  );

  return {
    appendLocalNostrMessage: chatWrites.appendLocalNostrMessage,
    appendLocalNostrReaction,
    chatWrites,
    knownReactionKeysRef,
    latestMessages: chatWrites.latestMessages,
    markLocalNostrMessageDeleted,
    nostrMessagesLocal,
    nostrReactionsLocal,
    removeLocalNostrMessagesByContactId,
    softDeleteLocalNostrReaction,
    softDeleteLocalNostrReactionsByWrapIds,
    storeRetractedReaction,
    updateLocalNostrMessage: chatWrites.updateLocalNostrMessage,
    updateLocalNostrReaction,
    writtenOf: chatWrites.writtenOf,
  };
};
