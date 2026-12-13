import { isPubkey, isRumorId } from "@linky-fit/linkstr";
import * as S from "@linky-fit/linksync";
import { useAtomSuspense } from "@linky-fit/linkstr-react";
import { Effect } from "effect";
import { reportAppLog } from "../../inspector/appLog";
import * as CI from "../../lib/contactIdentity";
import { DELETED_MESSAGE_CONTENT } from "../../lib/deletedMessage";
import { toReactionPatch, toReactionWriteRow } from "../../lib/messageRows";
import { buildReactionUpdate } from "../../lib/messageUpdates";
import { allWrites, NO_WRITE, type WriteOutcome } from "../../lib/storeWrite";
import { chatWritesAtom } from "../../state/messages/chatWrites";
import * as RM from "../../state/messages/readModel";
import type * as AT from "../../types/appTypes";
import { nowSeconds } from "../../utils/time";
import { makeLocalId, trimString as tr } from "../../utils/validation";
import { useRegistry } from "../helpers";

const NONE: AT.AppendedRow = { id: "", written: NO_WRITE };
const mkRxId = S.nostrReactionIdFor;
const ok = <T>(r: { ok: true; value: T } | { ok: false }) =>
  r.ok ? r.value : null;
const logRm = (pubkey: string, removed: number) =>
  reportAppLog({
    tag: "unknownSenders.removed",
    summary: `Removed ${removed} messages of an unknown sender`,
    links: { pubkey },
    payload: { removed },
  });
export const useMessageWrites = (p: {
  readonly conversations: S.ConversationsRepository;
  readonly unknownSenders: S.UnknownSendersRepository;
}) => {
  const cw = useAtomSuspense(chatWritesAtom).value;
  const reg = useRegistry();
  const { conversations: c, unknownSenders: u } = p;
  const w = cw.queueWrite;
  const rm = (id: string): Promise<WriteOutcome> => {
    const rid = ok(S.ReactionId.fromUnknown(id));
    return rid ? w("reaction removal", c.reactions.remove(rid)) : NO_WRITE;
  };
  const appendLocalNostrReaction: AT.AppendLocalNostrReaction = (r) => {
    const [mid, pk, em] = [tr(r.messageId), tr(r.reactorPubkey), tr(r.emoji)];
    if (!mid || !pk || !em) return NONE;
    const [wid, cid] = [tr(r.wrapId), tr(r.clientId)];
    const hit = reg.get(RM.localReactionsAtom).find((x) => {
      if ((cid && tr(x.clientId) === cid) || (wid && tr(x.wrapId) === wid))
        return true;
      const same = tr(x.messageId) === mid && tr(x.reactorPubkey) === pk;
      return same && tr(x.emoji) === em && x.createdAtSec === r.createdAtSec;
    });
    if (hit) return { id: tr(hit.id), written: NO_WRITE };
    const tg = cw.latestMessages().find((m) => tr(m.rumorId) === mid);
    const cId = tg && ok(S.ContactId.fromUnknown(tg.contactId));
    if (!cId) return NONE;
    const id =
      isRumorId(wid) && isPubkey(pk)
        ? mkRxId(wid, pk)
        : S.createId<"Reaction">();
    const pid = wid || `pending:${makeLocalId()}`;
    const row = toReactionWriteRow(id, S.directConversationIdFor(cId), r, pid);
    if (!row) return NONE;
    const ins = () => c.reactions.insertIfAbsent(row);
    const eff = Effect.flatMap(c.ensureDirect(cId), ins);
    return { id, written: w("reaction", eff) };
  };
  const updateLocalNostrReaction: AT.UpdateLocalNostrReaction = (id, up) => {
    const rid = ok(S.ReactionId.fromUnknown(tr(id)));
    if (!rid) return NO_WRITE;
    const nf = { scope: "messages", table: "reaction", id: rid };
    const eff = Effect.flatMap(c.reactions.byId(rid), (cur) => {
      if (!cur) return Effect.fail(new S.RowNotFound(nf));
      const pl = buildReactionUpdate(rid, up, cur);
      return pl ? c.reactions.update(rid, toReactionPatch(pl)) : Effect.void;
    });
    return w("reaction update", eff);
  };
  return {
    removeNostrReaction: rm,
    appendLocalNostrReaction,
    updateLocalNostrReaction,
    softDeleteLocalNostrReaction: (id: string) => void (tr(id) && rm(tr(id))),
    markLocalNostrMessageDeleted: (m: AT.LocalNostrMessage) => {
      const mid = ok(S.MessageId.fromUnknown(m.id));
      if (!mid) return NO_WRITE;
      const patch = {
        content: DELETED_MESSAGE_CONTENT,
        deletedAtSec: nowSeconds(),
        originalContent: null,
        replyToContent: null,
      };
      const tgt = CI.isUnknownContactId(m.contactId) ? u : c.messages;
      const ws = [w("message deletion", tgt.update(mid, patch))];
      const rid = tr(m.rumorId);
      if (rid)
        for (const r of reg.get(RM.localReactionsAtom))
          if (tr(r.messageId) === rid) ws.push(rm(r.id));
      return allWrites(ws);
    },
    removeLocalNostrMessagesByContactId: (cid: string) => {
      const nid = tr(cid);
      if (!nid) return;
      const pk = CI.readUnknownContactIdPubkey(nid);
      if (pk) {
        const tap = (n: number) => Effect.sync(() => logRm(pk, n));
        const eff = Effect.tap(u.removeSender(pk), tap);
        return void w("unknown sender removal", eff);
      }
      for (const m of reg.get(RM.contactMessagesAtom)) {
        if (tr(m.contactId) !== nid) continue;
        const mid = ok(S.MessageId.fromUnknown(m.id));
        if (mid) void w("message removal", c.messages.remove(mid));
      }
    },
  };
};
