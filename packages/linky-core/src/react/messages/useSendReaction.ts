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
import { latestReactionByReactor } from "../../lib/chatReactions";
import { resolveNostrChatIdentity } from "../../lib/contactIdentity";
import type { WriteOutcome } from "../../lib/storeWrite";
import type { Translate } from "../../i18n/index";
import { browserReportsOffline } from "../../utils/browserState";
import type { ReactionsByAuthor } from "./useMessageWrites";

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
  readStoredReactions: (
    messageId: string,
    reactorPubkey: string,
  ) => Promise<ReactionsByAuthor>;
  removeNostrReaction: (id: string) => Promise<WriteOutcome>;
  route: TRoute;
  selectedContact: TContact | null;
  setStatus: React.Dispatch<React.SetStateAction<string | null>>;
  t: Translate;
}

export const useSendReaction = <
  TRoute extends { kind: string },
  TContact extends ContactIdentityRowLike,
>({
  appendLocalNostrReaction,
  currentNsec,
  readStoredReactions,
  removeNostrReaction,
  route,
  selectedContact,
  setStatus,
  t,
}: UseSendReactionParams<TRoute, TContact>) => {
  const { enqueueOutbox } = useLinkstrCommands();

  // One change at a time, so each reads what the one before it stored.
  const lastChange = React.useRef<Promise<void>>(Promise.resolve());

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
        const latestOfMine = (reactions: readonly LocalNostrReaction[]) =>
          latestReactionByReactor(reactions).get(myPubHex) ?? null;

        // One reaction per user per message: replace mine, or toggle off on
        // the same emoji. UX policy lives here, not in linkstr.
        const storeChange = async () => {
          const { removed, standing } = await readStoredReactions(
            messageRumorId,
            myPubHex,
          );
          const shown = latestOfMine(standing);
          const added =
            shown?.emoji.trim() === emoji
              ? null
              : await storeReaction(latestOfMine([...standing, ...removed]));
          await Promise.all(
            standing.map((reaction) => removeNostrReaction(reaction.id)),
          );
          return { added, replaced: standing };
        };
        const storeReaction = async (previous: LocalNostrReaction | null) => {
          const clientId = ClientId.make(makeLocalId());
          // The peer shows the latest reaction, so this one wins even while an older one's retraction is missing.
          const sentAt = UnixSeconds.make(
            Math.max(nowSeconds(), (previous?.createdAtSec ?? 0) + 1),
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
          const { id, written } = appendLocalNostrReaction({
            messageId: messageRumorId,
            reactorPubkey: myPubHex,
            emoji,
            createdAtSec: sentAt,
            // The final id from the start, so a quick next change can retract it.
            wrapId: outboxRumorId(op, myPubHex) ?? `pending:${clientId}`,
            clientId,
            status: "pending",
          });
          const outcome = await written;
          if (!id || !outcome.ok) throw new Error("failed to persist reaction");
          return { op, ref: OutboxRef.make(`reaction:${id}`) };
        };
        const retractionOf = (reactions: readonly LocalNostrReaction[]) => {
          const [head, ...tail] = reactions
            .map((reaction) => reaction.wrapId.trim())
            .filter(isRumorId);
          if (head === undefined) return null;
          const op: OutboxOperation = {
            _tag: "reaction.retract",
            draft: new RetractionDraft({
              to: contactPubHex,
              reactionIds: [head, ...tail],
            }),
          };
          return { op, ref: OutboxRef.make(`retraction:${head}`) };
        };

        const change = lastChange.current.then(storeChange);
        lastChange.current = change.then(
          () => {},
          () => {},
        );
        const { added, replaced } = await change;
        const exits = await Promise.all(
          [added, retractionOf(replaced)]
            .filter((job) => job !== null)
            .map(enqueueOutbox),
        );
        const failed = exits.find(Exit.isFailure);
        if (failed) {
          setStatus(`${t("errorPrefix")}: ${Cause.pretty(failed.cause)}`);
          return;
        }
        if (exits.length > 0 && browserReportsOffline())
          setStatus(t("chatQueued"));
      } catch (e) {
        setStatus(`${t("errorPrefix")}: ${String(e ?? "unknown")}`);
      }
    },
    [
      appendLocalNostrReaction,
      currentNsec,
      enqueueOutbox,
      readStoredReactions,
      removeNostrReaction,
      route.kind,
      selectedContact,
      setStatus,
      t,
    ],
  );
};
