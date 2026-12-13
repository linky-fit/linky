import * as LS from "@linky-fit/linkstr";
import { useLinkstrCommands } from "@linky-fit/linkstr-react";
import { Cause, Exit, Result, Schema } from "effect";
import type { Translate } from "../../i18n/index";
import { resolveNostrChatIdentity } from "../../lib/contactIdentity";
import type { EditChatContext } from "../../state/messages/chat";
import type * as AT from "../../types/appTypes";
import { browserReportsOffline } from "../../utils/browserState";
import { makeLocalId } from "../../utils/validation";

const decodeText = Schema.decodeUnknownResult(LS.MessageText);
export type { EditChatContext };
export const useEditChatMessage = (s: {
  chatDraft: string;
  chatSendIsBusy: boolean;
  currentNsec: string | null;
  editContext: EditChatContext | null;
  route: { kind: string };
  selectedContact: AT.ContactIdentityRowLike | null;
  setChatDraft: (draft: string) => void;
  setChatSendIsBusy: (busy: boolean) => void;
  setEditContext: (ctx: EditChatContext | null) => void;
  setStatus: (status: string | null) => void;
  t: Translate;
  updateLocalNostrMessage: AT.UpdateLocalNostrMessage;
}) => {
  const { enqueueOutbox } = useLinkstrCommands();
  return async () => {
    const {
      editContext: ctx,
      selectedContact: ct,
      t,
      updateLocalNostrMessage: up,
    } = s;
    if (s.route.kind !== "chat" || !ct || !ctx || s.chatSendIsBusy) return;
    const [fromId, text] = [ctx.rumorId.trim(), s.chatDraft.trim()];
    if (!LS.isRumorId(fromId) || !text) return;
    if (!s.currentNsec) return s.setStatus(t("profileMissingNpub"));
    const err = (m: string) => s.setStatus(`${t("errorPrefix")}: ${m}`);
    s.setChatSendIsBusy(true);
    try {
      const id = await resolveNostrChatIdentity(s.currentNsec, ct);
      if (!id || !LS.isPubkey(id.contactPubHex))
        return s.setStatus(t("chatMissingContactNpub"));
      const dec = decodeText(text);
      if (Result.isFailure(dec)) throw new Error("invalid message text");
      const cid = LS.ClientId.make(makeLocalId());
      const [mid, to] = [ctx.messageId, id.contactPubHex];
      const orig = ctx.originalContent.trim() ? ctx.originalContent : null;
      up(mid, {
        content: text,
        status: "pending",
        wrapId: `pending:edit:${cid}`,
        pubkey: id.myPubHex,
        clientId: cid,
        rumorId: fromId,
        isEdited: true,
        editedAtSec: Math.ceil(Date.now() / 1e3),
        editedFromId: fromId,
        originalContent: orig,
      });
      void (s.setChatDraft(""), s.setEditContext(null));
      const d = { to, editOf: fromId, content: dec.success, clientId: cid };
      const draft = new LS.EditMessageDraft(d);
      const ref = LS.OutboxRef.make(`message:${mid}`);
      const ex = await enqueueOutbox({ op: { _tag: "chat.edit", draft }, ref });
      if (Exit.isFailure(ex)) return err(Cause.pretty(ex.cause));
      up(mid, { editedAtSec: ex.value.sentAt, rumorId: fromId });
      if (browserReportsOffline()) s.setStatus(t("chatQueued"));
    } catch (e) {
      err(String(e ?? "unknown"));
    } finally {
      s.setChatSendIsBusy(false);
    }
  };
};
