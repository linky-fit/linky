import type * as LSTR from "@linky-fit/linkstr";
import { reportAppLog } from "../inspector/appLog";
import type * as T from "../types/appTypes";
import { trimString as tr } from "../utils/validation";
import { buildUnknownContactId, normalizePubkeyHex } from "./contactIdentity";
import * as DM from "./deletedMessage";
import { parseCashuPaymentRequestMessage as parseReq } from "./paymentRequestMessage";
import { privateImageMessageContent } from "./privateImageMessage";
import { allWrites, FOR_NOW, NO_WRITE, type WriteOutcome } from "./storeWrite";
const bodyText = (b: LSTR.MessageBody) =>
  b._tag === "TextBody"
    ? b.text
    : b._tag === "TokenBody"
      ? b.token
      : privateImageMessageContent(b.image);
export interface ChatInboxContext {
  appendLocalNostrMessage: T.AppendLocalNostrMessage;
  identitySinceSec: number | null;
  isBlockedPubkey: (pubkey: string) => boolean;
  logPayStep: (step: string, data?: T.PaymentLogData) => void;
  messages: readonly T.LocalNostrMessage[];
  markLocalNostrMessageDeleted: (
    m: T.LocalNostrMessage,
  ) => Promise<WriteOutcome>;
  resolveContactId: (peerPubkey: string) => string | null;
  updateLocalNostrMessage: T.UpdateLocalNostrMessage;
  writtenOf: (messageId: string) => Promise<WriteOutcome>;
  visibleSinceSec: number | null;
}
export interface InsertedChatMessage {
  contactId: string;
  content: string;
  createdAtSec: number;
  messageId: string;
  peerPubkey: string;
}
const NONE = { inserted: null, written: NO_WRITE };
const LATER = { inserted: null, written: FOR_NOW };
const upd = (written: Promise<WriteOutcome>) => ({ inserted: null, written });
const isInFrom = (m: T.LocalNostrMessage, cid: string, pk: string) =>
  tr(m.direction) === "in" &&
  (tr(m.contactId) === cid || normalizePubkeyHex(m.pubkey) === pk);
export const applyChatMessageReceived = (
  ev: LSTR.ChatMessageReceived,
  ctx: ChatInboxContext,
): { inserted: InsertedChatMessage | null; written: Promise<WriteOutcome> } => {
  if (ctx.isBlockedPubkey(ev.from)) return LATER;
  if (ctx.identitySinceSec !== null && ev.sentAt < ctx.identitySinceSec)
    return NONE;
  if (ctx.visibleSinceSec !== null && ev.sentAt < ctx.visibleSinceSec)
    return LATER;
  const cid = ctx.resolveContactId(ev.from) ?? buildUnknownContactId(ev.from);
  if (!cid) return NONE;
  const content = bodyText(ev.body);
  const scoped = ctx.messages.filter((m) => isInFrom(m, cid, ev.from));
  if (ev.editOf !== null) {
    const eo = ev.editOf;
    const tgt = scoped.find(
      (m) => tr(m.rumorId) === eo || tr(m.editedFromId) === eo,
    );
    if (
      parseReq(content) ||
      (tgt && parseReq(tgt.originalContent || tgt.content))
    ) {
      reportAppLog({
        tag: "paymentRequest.editRejected",
        summary: "Ignored an edit to an immutable payment request",
        links: { rumor: ev.messageId, message: eo },
        payload: null,
      });
      return NONE;
    }
    if (tgt) {
      if (DM.isDeletedMessage(tgt)) return NONE;
      const tid = tr(tgt.id);
      if (tgt.isEdited && (tgt.editedAtSec ?? 0) >= ev.sentAt)
        return upd(ctx.writtenOf(tid));
      return tid
        ? upd(
            ctx.updateLocalNostrMessage(tid, {
              content,
              status: "sent",
              pubkey: ev.from,
              rumorId: eo,
              isEdited: true,
              editedAtSec: ev.sentAt,
              editedFromId: eo,
              originalContent: tr(tgt.originalContent) || tgt.content || null,
            }),
          )
        : NONE;
    }
  } else {
    const ed = scoped.find((m) => tr(m.editedFromId) === ev.messageId);
    if (ed && parseReq(content))
      return upd(
        ctx.updateLocalNostrMessage(ed.id, {
          content,
          originalContent: null,
          isEdited: false,
          editedAtSec: null,
          editedFromId: null,
          createdAtSec: ev.sentAt,
          rumorId: ev.messageId,
          wrapId: ev.messageId,
          pubkey: ev.from,
        }),
      );
    if (ed) {
      const id = tr(ed.id);
      return !tr(ed.originalContent) && !DM.isDeletedMessage(ed) && id
        ? upd(ctx.updateLocalNostrMessage(id, { originalContent: content }))
        : NONE;
    }
  }
  const rumorId = ev.editOf ?? ev.messageId;
  const cur = scoped.find(
    (m) =>
      tr(m.rumorId) === rumorId ||
      (ev.clientId !== null && m.clientId === ev.clientId),
  );
  if (cur) {
    const id = tr(cur.id);
    return (cur.status ?? "sent") === "pending"
      ? upd(ctx.updateLocalNostrMessage(id, { status: "sent" }))
      : upd(ctx.writtenOf(id));
  }
  const app = ctx.appendLocalNostrMessage({
    contactId: cid,
    direction: "in",
    content,
    wrapId: ev.messageId,
    rumorId,
    pubkey: ev.from,
    createdAtSec: ev.sentAt,
    status: "sent",
    ...(ev.clientId !== null ? { clientId: ev.clientId } : {}),
    ...(ev.replyTo !== null ? { replyToId: ev.replyTo } : {}),
    ...(ev.root !== null ? { rootMessageId: ev.root } : {}),
    ...(ev.editOf !== null
      ? { isEdited: true, editedAtSec: ev.sentAt, editedFromId: ev.editOf }
      : {}),
  });
  return app.id
    ? {
        inserted: {
          contactId: cid,
          content,
          createdAtSec: ev.sentAt,
          messageId: app.id,
          peerPubkey: ev.from,
        },
        written: app.written,
      }
    : NONE;
};
export const applyOwnChatMessageConfirmed = (
  ev: LSTR.OwnChatMessageConfirmed,
  ctx: ChatInboxContext,
): Promise<WriteOutcome> => {
  if (ctx.identitySinceSec !== null && ev.sentAt < ctx.identitySinceSec)
    return NO_WRITE;
  const out = ctx.messages.filter((m) => tr(m.direction) === "out");
  const row =
    (ev.clientId !== null
      ? out.find((m) => tr(m.clientId) === ev.clientId)
      : undefined) ?? out.find((m) => tr(m.rumorId) === ev.messageId);
  if (!row) return FOR_NOW;
  if ((row.status ?? "sent") !== "pending") return NO_WRITE;
  const w = ctx.updateLocalNostrMessage(tr(row.id), {
    status: "sent",
    ...(tr(row.rumorId) ? {} : { rumorId: ev.editOf ?? ev.messageId }),
  });
  ctx.logPayStep("message-ack", {
    contactId: tr(row.contactId),
    clientId: ev.clientId,
    rumorId: ev.messageId,
  });
  return w;
};
export const applyChatMessageDeletion = (
  ev: LSTR.ChatMessageDeleted | LSTR.OwnChatMessageDeletionConfirmed,
  ctx: ChatInboxContext,
): Promise<WriteOutcome> => {
  const byPeer = ev._tag === "ChatMessageDeleted";
  const peer = byPeer ? ev.from : ev.to;
  if (byPeer && ctx.isBlockedPubkey(peer)) return FOR_NOW;
  if (ctx.identitySinceSec !== null && ev.sentAt < ctx.identitySinceSec)
    return NO_WRITE;
  const cid = ctx.resolveContactId(peer) ?? buildUnknownContactId(peer);
  if (!cid) return NO_WRITE;
  const matches = ctx.messages.filter(
    (m) =>
      (tr(m.contactId) === cid || isInFrom(m, cid, peer)) &&
      (tr(m.rumorId) === ev.deleteOf || tr(m.editedFromId) === ev.deleteOf),
  );
  if (!matches.length) {
    if (
      !byPeer ||
      (ctx.visibleSinceSec !== null && ev.sentAt < ctx.visibleSinceSec)
    )
      return FOR_NOW;
    reportAppLog({
      tag: "messages.deletedBeforeArrival",
      summary:
        "Kept a placeholder for a message the peer deleted before it arrived",
      links: { rumor: ev.deletionId, message: ev.deleteOf, pubkey: ev.from },
      payload: null,
    });
    return ctx.appendLocalNostrMessage({
      contactId: cid,
      direction: "in",
      content: DM.DELETED_MESSAGE_CONTENT,
      wrapId: ev.deleteOf,
      rumorId: ev.deleteOf,
      pubkey: ev.from,
      createdAtSec: ev.sentAt,
      deletedAtSec: ev.sentAt,
      status: "sent",
    }).written;
  }
  const tgts = matches.filter(
    (m) => !DM.isDeletedMessage(m) && !DM.carriesPayment(m.content),
  );
  if (!tgts.length)
    return allWrites(matches.map((m) => ctx.writtenOf(tr(m.id))));
  reportAppLog({
    tag: byPeer ? "messages.deletedByPeer" : "messages.deletionConfirmed",
    summary: byPeer
      ? "Replaced a message the peer deleted with a placeholder"
      : "Replaced a message deleted from another device with a placeholder",
    links: { rumor: ev.deletionId, message: ev.deleteOf, pubkey: peer },
    payload: { deleted: tgts.length },
  });
  return allWrites(tgts.map((m) => ctx.markLocalNostrMessageDeleted(m)));
};
