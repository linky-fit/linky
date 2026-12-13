import * as LS from "@linky-fit/linkstr";
import { useLinkstrCommands } from "@linky-fit/linkstr-react";
import { Cause, Exit, Schema } from "effect";
import type { Translate } from "../../i18n/index";
import { resolveNostrChatIdentity } from "../../lib/contactIdentity";
import type * as AT from "../../types/appTypes";
import { browserReportsOffline } from "../../utils/browserState";
import { makeLocalId } from "../../utils/validation";

const isEmoji = Schema.is(LS.Emoji);
export const useSendReaction = (s: {
  appendLocalNostrReaction: AT.AppendLocalNostrReaction;
  currentNsec: string | null;
  reactionsByMessageId: ReadonlyMap<string, AT.LocalNostrReaction[]>;
  route: { kind: string };
  selectedContact: AT.ContactIdentityRowLike | null;
  setStatus: (status: string | null) => void;
  softDeleteLocalNostrReaction: (id: string) => void;
  t: Translate;
  updateLocalNostrReaction: AT.UpdateLocalNostrReaction;
}) => {
  const { enqueueOutbox, retractReaction } = useLinkstrCommands();
  return async (a: {
    emoji: string;
    messageAuthorPubkey: string;
    messageRumorId: string;
    targetKind: LS.TargetKind;
  }) => {
    const { selectedContact: ct, t } = s;
    if (s.route.kind !== "chat" || !ct) return;
    if (!s.currentNsec) return s.setStatus(t("profileMissingNpub"));
    const [rid, emoji, author] = [
      a.messageRumorId.trim(),
      a.emoji.trim(),
      a.messageAuthorPubkey.trim(),
    ];
    if (!LS.isRumorId(rid) || !isEmoji(emoji) || !LS.isPubkey(author)) return;
    const err = (m: string) => s.setStatus(`${t("errorPrefix")}: ${m}`);
    try {
      const id = await resolveNostrChatIdentity(s.currentNsec, ct);
      if (!id || !LS.isPubkey(id.contactPubHex))
        return s.setStatus(t("chatMissingContactNpub"));
      const [offline, to] = [browserReportsOffline(), id.contactPubHex];
      const all = s.reactionsByMessageId.get(rid) ?? [];
      const mine = all.filter((r) => r.reactorPubkey.trim() === id.myPubHex);
      if (mine.length) {
        for (const r of mine) s.softDeleteLocalNostrReaction(r.id);
        const [h, ...tl] = mine
          .map((r) => r.wrapId.trim())
          .filter(LS.isRumorId);
        if (h !== undefined && !offline) {
          const d = new LS.RetractionDraft({ to, reactionIds: [h, ...tl] });
          if (Exit.isFailure(await retractReaction(d)))
            s.setStatus(t("chatQueued"));
        }
        if (mine.some((r) => r.emoji.trim() === emoji)) return;
      }
      const cid = LS.ClientId.make(makeLocalId());
      const pid = s.appendLocalNostrReaction({
        messageId: rid,
        reactorPubkey: id.myPubHex,
        emoji,
        createdAtSec: Math.ceil(Date.now() / 1e3),
        wrapId: `pending:${cid}`,
        clientId: cid,
        status: "pending",
      }).id;
      if (!pid) throw new Error("failed to persist reaction");
      const draft = new LS.ReactionDraft({
        to,
        target: rid,
        targetKind: a.targetKind,
        targetAuthor: author,
        emoji,
        clientId: cid,
      });
      const ref = LS.OutboxRef.make(`reaction:${pid}`);
      const ex = await enqueueOutbox({ op: { _tag: "reaction", draft }, ref });
      if (Exit.isFailure(ex)) return err(Cause.pretty(ex.cause));
      s.updateLocalNostrReaction(pid, { wrapId: ex.value.rumorId });
      if (offline) s.setStatus(t("chatQueued"));
    } catch (e) {
      err(String(e ?? "unknown"));
    }
  };
};
