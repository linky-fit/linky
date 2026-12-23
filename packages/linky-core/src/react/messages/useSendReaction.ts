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
import type { WriteOutcome } from "../../lib/storeWrite";
import type { Translate } from "../../i18n/index";
import { browserReportsOffline } from "../../utils/browserState";
import type { ReactionsByAuthor } from "./useMessageWrites";

const isPubkey = Schema.is(Pubkey);
const isRumorId = Schema.is(RumorId);
const isEmoji = Schema.is(Emoji);

/** The one a chat shows for its author; the first of equally late ones, as in `aggregateReactions`. */
const latestReaction = (
  reactions: readonly LocalNostrReaction[],
): LocalNostrReaction | null =>
  reactions.reduce<LocalNostrReaction | null>(
    (latest, reaction) =>
      latest && latest.createdAtSec >= reaction.createdAtSec
        ? latest
        : reaction,
    null,
  );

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
  const { enqueueOutbox, retractReaction: linkstrRetract } =
    useLinkstrCommands();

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
        const isOffline = browserReportsOffline();

        // One reaction per user per message: replace mine, or toggle off on
        // the same emoji. UX policy lives here, not in linkstr.
        const storeChange = async () => {
          const { removed, standing } = await readStoredReactions(
            messageRumorId,
            myPubHex,
          );
          const shown = latestReaction(standing);
          const added =
            shown?.emoji.trim() === emoji
              ? null
              : await storeReaction(latestReaction([...standing, ...removed]));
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
        const retract = async (reactions: readonly LocalNostrReaction[]) => {
          const [head, ...tail] = reactions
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

        const change = lastChange.current.then(storeChange);
        lastChange.current = change.then(
          () => {},
          () => {},
        );
        const { added, replaced } = await change;
        void retract(replaced);
        if (!added) return;

        const exit = await enqueueOutbox(added);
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
      readStoredReactions,
      removeNostrReaction,
      route.kind,
      selectedContact,
      setStatus,
      t,
    ],
  );
};
