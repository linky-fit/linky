import * as LS from "@linky-fit/linkstr";
import { useLinkstrCommands } from "@linky-fit/linkstr-react";
import { Cause, Exit } from "effect";
import type { Translate } from "../../i18n/index";
import { reportAppLog } from "../../inspector/appLog";
import { resolveNostrChatIdentity } from "../../lib/contactIdentity";
import { parsePrivateImageMessage } from "../../lib/privateImageMessage";
import type { WriteOutcome } from "../../lib/storeWrite";
import type * as AT from "../../types/appTypes";
import { makeLocalId } from "../../utils/validation";

type Msg = AT.LocalNostrMessage;
export const useDeleteChatMessage = (s: {
  currentNsec: string | null;
  markLocalNostrMessageDeleted: (m: Msg) => Promise<WriteOutcome>;
  selectedContact: AT.ContactIdentityRowLike | null;
  setStatus: (status: string) => void;
  t: Translate;
}) => {
  const { enqueueOutbox } = useLinkstrCommands();
  return async (m: Msg) => {
    const mid = m.id.trim();
    if (!mid) return;
    const rid = (m.rumorId ?? "").trim();
    void s.markLocalNostrMessageDeleted(m);
    if (!LS.isRumorId(rid)) return;
    if (!s.currentNsec) return s.setStatus(s.t("profileMissingNpub"));
    const err = (msg: string) => s.setStatus(`${s.t("errorPrefix")}: ${msg}`);
    try {
      const ct = s.selectedContact;
      const id = ct && (await resolveNostrChatIdentity(s.currentNsec, ct));
      if (!id || !LS.isPubkey(id.contactPubHex))
        return s.setStatus(s.t("chatMissingContactNpub"));
      const draft = new LS.DeleteMessageDraft({
        to: id.contactPubHex,
        deleteOf: rid,
        deleteOfKind: parsePrivateImageMessage(m.content) ? "image" : "text",
        clientId: LS.ClientId.make(makeLocalId()),
      });
      const ref = LS.OutboxRef.make(`deletion:${mid}`);
      const ex = await enqueueOutbox({
        op: { _tag: "chat.delete", draft },
        ref,
      });
      if (Exit.isFailure(ex)) return err(Cause.pretty(ex.cause));
      reportAppLog({
        tag: "messages.deleted",
        summary: "Deleted a message for both sides",
        links: { rumor: ex.value.rumorId, message: rid, contact: m.contactId },
        payload: { direction: m.direction },
      });
    } catch (e) {
      err(String(e ?? "unknown"));
    }
  };
};
