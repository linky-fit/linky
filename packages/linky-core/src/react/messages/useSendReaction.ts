import {
  ClientId,
  Emoji,
  OutboxRef,
  outboxRumorId,
  Pubkey,
  ReactionDraft,
  RetractionDraft,
  RumorId,
  TargetKind,
  UnixSeconds,
  type OutboxOperation,
} from "@linky-fit/linkstr";
import { useLinkstrCommands } from "@linky-fit/linkstr-react";
import { Cause, Exit, Schema } from "effect";
import React from "react";
import { nowSeconds } from "../../utils/time";
import { makeLocalId } from "../../utils/validation";
import type {
  AppendLocalNostrReaction,
  ContactIdentityRowLike,
  LocalNostrReaction,
  NewLocalNostrReaction,
} from "../../types/appTypes";
import { resolveNostrChatIdentity } from "../../lib/contactIdentity";
import type { Translate } from "../../i18n/index";
import { browserReportsOffline } from "../../utils/browserState";

const isPubkey = Schema.is(Pubkey);
const isRumorId = Schema.is(RumorId);
const isEmoji = Schema.is(Emoji);

interface SendReactionArgs {
  emoji: string;
  messageAuthorPubkey: string;
  messageRumorId: string;
  targetKind: TargetKind;
}

interface UseSendReactionParams<
  TRoute extends { kind: string },
  TContact extends ContactIdentityRowLike,
> {
  appendLocalNostrReaction: AppendLocalNostrReaction;
  currentNsec: string | null;
  reactionsByMessageId: ReadonlyMap<string, LocalNostrReaction[]>;
  route: TRoute;
  selectedContact: TContact | null;
  setStatus: React.Dispatch<React.SetStateAction<string | null>>;
  softDeleteLocalNostrReaction: (id: string) => void;
  t: Translate;
}

export const useSendReaction = <
  TRoute extends { kind: string },
  TContact extends ContactIdentityRowLike,
>({
  appendLocalNostrReaction,
  currentNsec,
  reactionsByMessageId,
  route,
  selectedContact,
  setStatus,
  softDeleteLocalNostrReaction,
  t,
}: UseSendReactionParams<TRoute, TContact>) => {
  const { enqueueOutbox, retractReaction: linkstrRetract } =
    useLinkstrCommands();

  // My changes the stored reactions may not show yet, for a next change made right after.
  const unpublished = React.useRef<{
    /** Counts only while the message's stored reactions are still the ones it was added to. */
    added: {
      reaction: LocalNostrReaction;
      stored: LocalNostrReaction[] | undefined;
    } | null;
    removedIds: Set<string>;
  }>({ added: null, removedIds: new Set() });

  return React.useCallback(
    async (args: SendReactionArgs) => {
      if (route.kind !== "chat") return;
      if (!selectedContact) return;
      if (!currentNsec) {
        setStatus(t("profileMissingNpub"));
        return;
      }

      const messageRumorId = args.messageRumorId.trim();
      const emoji = args.emoji.trim();
      const messageAuthorPubkey = args.messageAuthorPubkey.trim();
      if (
        !isRumorId(messageRumorId) ||
        !isEmoji(emoji) ||
        !isPubkey(messageAuthorPubkey)
      ) {
        return;
      }

      try {
        const identity = await resolveNostrChatIdentity(
          currentNsec,
          selectedContact,
        );
        if (
          !identity ||
          !isPubkey(identity.contactPubHex) ||
          !isPubkey(identity.myPubHex)
        ) {
          setStatus(t("chatMissingContactNpub"));
          return;
        }
        const { contactPubHex, myPubHex } = identity;
        const isOffline = browserReportsOffline();

        // One reaction per user per message: replace mine, or toggle off on
        // the same emoji. UX policy lives here, not in linkstr.
        const stored = reactionsByMessageId.get(messageRumorId);
        const { added, removedIds } = unpublished.current;
        const myReactions = [
          ...(stored ?? []),
          ...(added && added.stored === stored ? [added.reaction] : []),
        ].filter(
          (reaction) =>
            reaction.messageId.trim() === messageRumorId &&
            reaction.reactorPubkey.trim() === myPubHex &&
            !removedIds.has(reaction.id),
        );
        const hasSameEmoji = myReactions.at(-1)?.emoji.trim() === emoji;

        const removeMyReactions = async () => {
          for (const reaction of myReactions) {
            removedIds.add(reaction.id);
            softDeleteLocalNostrReaction(reaction.id);
          }
          const [head, ...tail] = myReactions
            .map((reaction) => reaction.wrapId.trim())
            .filter(isRumorId);
          if (head === undefined || isOffline) return;
          const exit = await linkstrRetract(
            new RetractionDraft({
              to: contactPubHex,
              reactionIds: [head, ...tail],
            }),
          );
          if (Exit.isFailure(exit)) setStatus(t("chatQueued"));
        };
        if (hasSameEmoji) return await removeMyReactions();

        const clientId = ClientId.make(makeLocalId());
        // The peer shows the latest reaction, so this one wins even while the old one's retraction is missing.
        const sentAt = UnixSeconds.make(
          Math.max(
            nowSeconds(),
            ...myReactions.map((reaction) => reaction.createdAtSec + 1),
          ),
        );
        const op: OutboxOperation = {
          _tag: "reaction",
          draft: new ReactionDraft({
            to: contactPubHex,
            target: messageRumorId,
            targetKind: args.targetKind,
            targetAuthor: messageAuthorPubkey,
            emoji,
            clientId,
            sentAt,
          }),
        };
        const reaction: NewLocalNostrReaction = {
          messageId: messageRumorId,
          reactorPubkey: myPubHex,
          emoji,
          createdAtSec: sentAt,
          // The final id from the start, so a quick next change can retract it.
          wrapId: outboxRumorId(op, myPubHex) ?? `pending:${clientId}`,
          clientId,
          status: "pending",
        };
        const reactionId = appendLocalNostrReaction(reaction).id;
        if (!reactionId) throw new Error("failed to persist reaction");
        unpublished.current.added = {
          reaction: { ...reaction, id: reactionId },
          stored,
        };
        void removeMyReactions();

        const exit = await enqueueOutbox({
          op,
          ref: OutboxRef.make(`reaction:${reactionId}`),
        });
        if (Exit.isFailure(exit)) {
          setStatus(`${t("errorPrefix")}: ${Cause.pretty(exit.cause)}`);
          return;
        }
        if (isOffline) setStatus(t("chatQueued"));
      } catch (e) {
        setStatus(`${t("errorPrefix")}: ${String(e ?? "unknown")}`);
      }
    },
    [
      appendLocalNostrReaction,
      currentNsec,
      enqueueOutbox,
      linkstrRetract,
      reactionsByMessageId,
      route.kind,
      selectedContact,
      setStatus,
      softDeleteLocalNostrReaction,
      t,
    ],
  );
};
