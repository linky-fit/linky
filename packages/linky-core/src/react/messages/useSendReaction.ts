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
        const myReactions = (
          reactionsByMessageId.get(messageRumorId) ?? []
        ).filter((reaction) => reaction.reactorPubkey.trim() === myPubHex);
        const hasSameEmoji = myReactions.some(
          (reaction) => reaction.emoji.trim() === emoji,
        );

        const removeMyReactions = async () => {
          for (const reaction of myReactions) {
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
        const reactionId = appendLocalNostrReaction({
          messageId: messageRumorId,
          reactorPubkey: myPubHex,
          emoji,
          createdAtSec: sentAt,
          // The final id from the start, so a quick next change can retract it.
          wrapId: outboxRumorId(op, myPubHex) ?? `pending:${clientId}`,
          clientId,
          status: "pending",
        }).id;
        if (!reactionId) throw new Error("failed to persist reaction");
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
