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
import {
  useLinkstrCommands,
  type EnqueueOutboxInput,
} from "@linky-fit/linkstr-react";
import { Cause, Exit, Schema } from "effect";
import React from "react";
import { nowSeconds } from "../../utils/time";
import { reportAppLog } from "../../inspector/appLog";
import { LocalizedError } from "../../utils/localizedError";
import { getUnknownErrorMessage } from "../../utils/unknown";
import { makeLocalId } from "../../utils/validation";
import type {
  AppendLocalNostrReaction,
  ContactIdentityRowLike,
  LocalNostrReaction,
} from "../../types/appTypes";
import { latestReactionByReactor } from "../../lib/chatReactions";
import { resolveNostrChatIdentity } from "../../lib/contactIdentity";
import { reportChatFailure } from "../../lib/chatFailure";
import { allWrites, type WriteOutcome } from "../../lib/storeWrite";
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
        const applyChange = async () => {
          const { removed, standing } = await readStoredReactions(
            messageRumorId,
            myPubHex,
          );
          const replaces = latestOfMine(standing)?.emoji.trim() !== emoji;
          if (replaces)
            await addReaction(latestOfMine([...standing, ...removed]));
          try {
            await removeReactions(standing);
          } catch (error) {
            if (!replaces) throw error;
            // Both sides show the new one, and the next change removes what stayed behind it.
            reportAppLog({
              tag: "reactions.oldKept",
              summary: "A replaced reaction could not be removed yet",
              links: { rumor: messageRumorId },
              payload: { reason: getUnknownErrorMessage(error, "unknown") },
            });
          }
        };
        const removeReactions = async (
          reactions: readonly LocalNostrReaction[],
        ) => {
          // Before the rows go: only they name the reactions a failed retraction still has to retract.
          await enqueueRetraction(reactions);
          const removed = await allWrites(
            reactions.map((reaction) => removeNostrReaction(reaction.id)),
          );
          if (!removed.ok)
            throw new LocalizedError("chatReactionNotRemoved", removed.error);
        };
        const enqueue = async (job: EnqueueOutboxInput) => {
          const exit = await enqueueOutbox(job);
          if (Exit.isFailure(exit)) throw Cause.squash(exit.cause);
        };
        const addReaction = async (previous: LocalNostrReaction | null) => {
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
          try {
            await enqueue({ op, ref: OutboxRef.make(`reaction:${id}`) });
          } catch (error) {
            const takenBack = await removeNostrReaction(id);
            throw takenBack.ok
              ? error
              : new LocalizedError("chatReactionLeftShown", error);
          }
        };
        const enqueueRetraction = async (
          reactions: readonly LocalNostrReaction[],
        ) => {
          const [head, ...tail] = reactions
            .map((reaction) => reaction.wrapId.trim())
            .filter(isRumorId);
          if (head === undefined) return;
          await enqueue({
            op: {
              _tag: "reaction.retract",
              draft: new RetractionDraft({
                to: contactPubHex,
                reactionIds: [head, ...tail],
              }),
            },
            ref: OutboxRef.make(`retraction:${head}`),
          });
        };

        const change = lastChange.current.then(applyChange);
        lastChange.current = change.catch(() => {});
        await change;
        if (browserReportsOffline()) setStatus(t("chatQueued"));
      } catch (e) {
        setStatus(
          t(
            reportChatFailure("reaction", e, "chatReactionFailed", {
              rumor: messageRumorId,
            }),
          ),
        );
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
