import * as LS from "@linky-fit/linkstr";
import { useLinkstrCommands } from "@linky-fit/linkstr-react";
import { Cause, Exit, Result, Schema } from "effect";
import type React from "react";
import { diag, msSince } from "../../diagnostics/diagnosticsLog";
import type { I18nKey, Translate } from "../../i18n/index";
import { reportAppLog } from "../../inspector/appLog";
import { resolveNostrChatIdentity } from "../../lib/contactIdentity";
import * as Img from "../../lib/privateImageMessage";
import type { PickedFile } from "../../lib/privateImageUpload";
import type { ReplyContext } from "../../state/messages/chat";
import type * as AT from "../../types/appTypes";
import { browserReportsOffline } from "../../utils/browserState";
import { nextFrame, nowSeconds } from "../../utils/time";
import { makeLocalId } from "../../utils/validation";

const decodeText = Schema.decodeUnknownResult(LS.MessageText);
export type { ReplyContext };
export type ChatSendOutcome = "enqueued" | "failed" | "stored";
type Auth = { readonly privateKey: Uint8Array };
export interface ChatPrivateImages<F extends PickedFile = File> {
  readonly rejectionOf: (file: F) => I18nKey | null;
  readonly upload: (file: F, auth: Auth) => Promise<LS.PrivateImage>;
}
type SendOpts<F extends PickedFile> = {
  clearDraft?: boolean;
  clearReplyContext?: boolean;
  imageFile?: F | null;
  replyContext?: ReplyContext | null;
  text?: string;
};
type Enq = { clientId: LS.ClientId; rumorId: LS.RumorId };
type Lks = Record<string, string>;
type Params<F extends PickedFile> = {
  appendLocalNostrMessage: AT.AppendLocalNostrMessage;
  attachedListing: LS.SharedListing | null;
  chatDraft: string;
  clearAttachedListing: () => void;
  chatSendIsBusy: boolean;
  currentNsec: string | null;
  route: { kind: string };
  replyContext: ReplyContext | null;
  readReplyContext: () => ReplyContext | null;
  selectedContact: AT.ContactIdentityRowLike | null;
  setReplyContext: React.Dispatch<React.SetStateAction<ReplyContext | null>>;
  setChatDraft: React.Dispatch<React.SetStateAction<string>>;
  setChatSendIsBusy: (busy: boolean) => void;
  setStatus: (status: string | null) => void;
  t: Translate;
  triggerChatScrollToBottom: (messageId?: string) => void;
  updateLocalNostrMessage: AT.UpdateLocalNostrMessage;
  privateImages: ChatPrivateImages<F> | null;
  reportEnqueued?: ((e: Enq) => void) | undefined;
};
const OK_ROUTES = new Set(["chat", "contactPay", "bankPaymentOffer"]);
const logShare = (links: Lks, s: LS.SharedListing, hasNote: boolean) => {
  const { id, image, side } = s.listing;
  reportAppLog({
    tag: "listings.sharedSent",
    summary: `Shared listing sent: ${side}`,
    links: { ...links, pubkey: s.author },
    payload: { hasImage: image !== undefined, hasNote, listingId: id },
  });
};
export function useSendChatMessage<F extends PickedFile = File>(s: Params<F>) {
  const { enqueueOutbox } = useLinkstrCommands();
  return async (opts?: SendOpts<F>): Promise<ChatSendOutcome> => {
    const { selectedContact: ct, t, privateImages: imgs } = s;
    const fail = (m?: string) => (m && s.setStatus(m), "failed" as const);
    const err = (m: string) => s.setStatus(`${t("errorPrefix")}: ${m}`);
    if (!OK_ROUTES.has(s.route.kind) || !ct || s.chatSendIsBusy)
      return "failed";
    const file = opts?.imageFile ?? null;
    const listing = file || opts?.text !== undefined ? null : s.attachedListing;
    const note = (opts?.text ?? s.chatDraft).trim();
    const text = listing ? LS.sharedListingMessageText(listing, note) : note;
    if ((!text && !file) || (file && !imgs)) return "failed";
    if (!s.currentNsec) return fail(t("profileMissingNpub"));
    const rej = file && imgs ? imgs.rejectionOf(file) : null;
    if (rej) return fail(t(rej));
    s.setChatSendIsBusy(true);
    const [st0, cidStr] = [performance.now(), String(ct.id)];
    diag("send.start", { contact: cidStr });
    const reply = opts?.replyContext ?? s.readReplyContext() ?? s.replyContext;
    const rid = (reply?.replyToId ?? "").trim();
    const clrD = opts?.clearDraft !== false;
    const clrR = (opts?.clearReplyContext ?? clrD) && rid !== "";
    const prevD = s.chatDraft;
    let [dTaken, rTaken, stored] = [false, false, false];
    const takeD = (c: string) =>
      prevD && c === prevD ? ((dTaken = true), "") : c;
    if (clrD) s.setChatDraft(takeD);
    const eqR = (p: ReplyContext | null) => (p?.replyToId ?? "").trim() === rid;
    if (clrR) s.setReplyContext((p) => (eqR(p) ? ((rTaken = true), null) : p));
    try {
      if (dTaken || rTaken) await nextFrame();
      const id = await resolveNostrChatIdentity(s.currentNsec, ct);
      if (!id || !LS.isPubkey(id.contactPubHex))
        return fail(t("chatMissingContactNpub"));
      const cid = LS.ClientId.make(makeLocalId());
      const up = { privateKey: id.privBytes };
      const img = file && imgs ? await imgs.upload(file, up) : null;
      const replyTo = LS.isRumorId(rid) ? rid : undefined;
      const rootStr = (reply?.rootMessageId ?? "").trim();
      const rawRoot = rootStr || replyTo;
      const root = replyTo && LS.isRumorId(rawRoot) ? rawRoot : undefined;
      const sentAt = LS.UnixSeconds.make(nowSeconds());
      const opt = { ...(replyTo && { replyTo }), ...(root && { root }) };
      const b = { to: id.contactPubHex, clientId: cid, sentAt, ...opt };
      let op: LS.OutboxOperation;
      if (img) {
        const draft = new LS.ImageMessageDraft({ ...b, image: img });
        op = { _tag: "chat.image", draft };
      } else {
        const dec = decodeText(text);
        if (Result.isFailure(dec)) throw new Error("invalid message text");
        const draft = new LS.TextMessageDraft({ ...b, content: dec.success });
        op = { _tag: "chat.text", draft };
      }
      const rumorId = LS.isPubkey(id.myPubHex)
        ? LS.outboxRumorId(op, id.myPubHex)
        : null;
      const rf = reply?.replyToId
        ? {
            replyToId: reply.replyToId,
            replyToContent: reply.replyToContent,
            rootMessageId: rootStr || reply.replyToId,
          }
        : {};
      const app = s.appendLocalNostrMessage({
        contactId: cidStr,
        direction: "out",
        content: img ? Img.privateImageMessageContent(img) : text,
        wrapId: `pending:${cid}`,
        rumorId,
        pubkey: id.myPubHex,
        createdAtSec: sentAt,
        status: "pending",
        clientId: cid,
        ...rf,
      });
      const pid = app.id;
      if (!pid) throw new Error("failed to persist message");
      const base = { client: cid, message: pid };
      const stage = (k: string, f = {}) =>
        diag(`send.${k}`, { ...base, ms: msSince(st0), ...f });
      stage("appended", { image: img !== null });
      s.triggerChatScrollToBottom(pid);
      const w = await app.written;
      stage("localWritten", { ok: w.ok });
      if (!w.ok) throw new Error(w.error);
      stored = true;
      if (listing) s.clearAttachedListing();
      await nextFrame();
      const t0 = performance.now();
      const ref = LS.OutboxRef.make(`message:${pid}`);
      const ex = await enqueueOutbox({ op, ref });
      const ok = Exit.isSuccess(ex);
      const rumor = ok ? ex.value.rumorId : null;
      stage("enqueued", { enqueueMs: msSince(t0), ok, rumor });
      if (!ok) return (err(Cause.pretty(ex.cause)), "stored");
      const rId = ex.value.rumorId;
      if (rId !== rumorId) s.updateLocalNostrMessage(pid, { rumorId: rId });
      const sh = { contact: cidStr, message: pid, rumor: rId };
      if (listing) logShare(sh, listing, note !== "");
      s.reportEnqueued?.({ clientId: cid, rumorId: rId });
      if (browserReportsOffline()) s.setStatus(t("chatQueued"));
      return "enqueued";
    } catch (e) {
      const k = Img.chatAttachmentErrorKey(e);
      return (k ? s.setStatus(t(k)) : err(String(e ?? "unknown")), "failed");
    } finally {
      const restD = (c: string) =>
        !dTaken ? c : c.trim() ? `${prevD}\n${c}` : prevD;
      if (!stored && clrD) s.setChatDraft(restD);
      if (!stored && clrR)
        s.setReplyContext((p) => (rTaken && p === null ? reply : p));
      s.setChatSendIsBusy(false);
    }
  };
}
