import type {
  ChatMessageDeleted,
  ChatMessageReceived,
  MessageBody,
  OwnChatMessageConfirmed,
  OwnChatMessageDeletionConfirmed,
} from "@linky-fit/linkstr";
import { reportAppLog } from "../inspector/appLog";
import type {
  AppendLocalNostrMessage,
  LocalNostrMessage,
  PaymentLogData,
  UpdateLocalNostrMessage,
} from "../types/appTypes";
import { trimString } from "../utils/validation";
import { buildUnknownContactId, normalizePubkeyHex } from "./contactIdentity";
import {
  carriesPayment,
  DELETED_MESSAGE_CONTENT,
  isDeletedMessage,
} from "./deletedMessage";
import { parseCashuPaymentRequestMessage } from "./paymentRequestMessage";
import { privateImageMessageContent } from "./privateImageMessage";
import { allWrites, FOR_NOW, NO_WRITE, type WriteOutcome } from "./storeWrite";

const contentFromBody = (body: MessageBody): string =>
  body._tag === "TextBody"
    ? body.text
    : body._tag === "TokenBody"
      ? body.token
      : privateImageMessageContent(body.image);

export interface ChatInboxContext {
  appendLocalNostrMessage: AppendLocalNostrMessage;
  identitySinceSec: number | null;
  isBlockedPubkey: (pubkey: string) => boolean;
  logPayStep: (step: string, data?: PaymentLogData) => void;
  messages: readonly LocalNostrMessage[];
  markLocalNostrMessageDeleted: (
    message: LocalNostrMessage,
  ) => Promise<WriteOutcome>;
  resolveContactId: (peerPubkey: string) => string | null;
  updateLocalNostrMessage: UpdateLocalNostrMessage;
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
const updated = (written: Promise<WriteOutcome>) => ({
  inserted: null,
  written,
});

const isIncomingFrom = (
  m: LocalNostrMessage,
  contactId: string,
  peerPubkey: string,
): boolean =>
  trimString(m.direction) === "in" &&
  (trimString(m.contactId) === contactId ||
    normalizePubkeyHex(m.pubkey) === peerPubkey);

export const applyChatMessageReceived = (
  event: ChatMessageReceived,
  ctx: ChatInboxContext,
): { inserted: InsertedChatMessage | null; written: Promise<WriteOutcome> } => {
  if (ctx.isBlockedPubkey(event.from)) return LATER;
  if (ctx.identitySinceSec !== null && event.sentAt < ctx.identitySinceSec)
    return NONE;
  if (ctx.visibleSinceSec !== null && event.sentAt < ctx.visibleSinceSec)
    return LATER;
  const contactId =
    ctx.resolveContactId(event.from) ?? buildUnknownContactId(event.from);
  if (!contactId) return NONE;

  const content = contentFromBody(event.body);
  const scoped = ctx.messages.filter((m) =>
    isIncomingFrom(m, contactId, event.from),
  );

  if (event.editOf !== null) {
    const editOf = event.editOf;
    const target = scoped.find(
      (m) =>
        trimString(m.rumorId) === editOf ||
        trimString(m.editedFromId) === editOf,
    );
    if (
      parseCashuPaymentRequestMessage(content) ||
      (target &&
        parseCashuPaymentRequestMessage(
          target.originalContent || target.content,
        ))
    ) {
      reportAppLog({
        tag: "paymentRequest.editRejected",
        summary: "Ignored an edit to an immutable payment request",
        links: { rumor: event.messageId, message: editOf },
        payload: null,
      });
      return NONE;
    }
    if (target) {
      if (isDeletedMessage(target)) return NONE;
      if (target.isEdited && (target.editedAtSec ?? 0) >= event.sentAt)
        return updated(ctx.writtenOf(trimString(target.id)));
      const targetId = trimString(target.id);
      if (!targetId) return NONE;
      return updated(
        ctx.updateLocalNostrMessage(targetId, {
          content,
          status: "sent",
          pubkey: event.from,
          rumorId: editOf,
          isEdited: true,
          editedAtSec: event.sentAt,
          editedFromId: editOf,
          originalContent:
            trimString(target.originalContent) || target.content || null,
        }),
      );
    }
  } else {
    const edited = scoped.find(
      (m) => trimString(m.editedFromId) === event.messageId,
    );
    if (edited && parseCashuPaymentRequestMessage(content)) {
      return updated(
        ctx.updateLocalNostrMessage(edited.id, {
          content,
          originalContent: null,
          isEdited: false,
          editedAtSec: null,
          editedFromId: null,
          createdAtSec: event.sentAt,
          rumorId: event.messageId,
          wrapId: event.messageId,
          pubkey: event.from,
        }),
      );
    }
    if (edited) {
      const id = trimString(edited.id);
      return !trimString(edited.originalContent) &&
        !isDeletedMessage(edited) &&
        id
        ? updated(ctx.updateLocalNostrMessage(id, { originalContent: content }))
        : NONE;
    }
  }

  const stableRumorId = event.editOf ?? event.messageId;
  const existing = scoped.find(
    (m) =>
      trimString(m.rumorId) === stableRumorId ||
      (event.clientId !== null && m.clientId === event.clientId),
  );
  if (existing) {
    const id = trimString(existing.id);
    return (existing.status ?? "sent") === "pending"
      ? updated(ctx.updateLocalNostrMessage(id, { status: "sent" }))
      : updated(ctx.writtenOf(id));
  }

  const appended = ctx.appendLocalNostrMessage({
    contactId,
    direction: "in",
    content,
    wrapId: event.messageId,
    rumorId: stableRumorId,
    pubkey: event.from,
    createdAtSec: event.sentAt,
    status: "sent",
    ...(event.clientId !== null ? { clientId: event.clientId } : {}),
    ...(event.replyTo !== null ? { replyToId: event.replyTo } : {}),
    ...(event.root !== null ? { rootMessageId: event.root } : {}),
    ...(event.editOf !== null
      ? {
          isEdited: true,
          editedAtSec: event.sentAt,
          editedFromId: event.editOf,
        }
      : {}),
  });
  return appended.id
    ? {
        inserted: {
          contactId,
          content,
          createdAtSec: event.sentAt,
          messageId: appended.id,
          peerPubkey: event.from,
        },
        written: appended.written,
      }
    : NONE;
};

export const applyOwnChatMessageConfirmed = (
  event: OwnChatMessageConfirmed,
  ctx: ChatInboxContext,
): Promise<WriteOutcome> => {
  if (ctx.identitySinceSec !== null && event.sentAt < ctx.identitySinceSec)
    return NO_WRITE;
  const outgoing = ctx.messages.filter(
    (m) => trimString(m.direction) === "out",
  );
  const row =
    (event.clientId !== null
      ? outgoing.find((m) => trimString(m.clientId) === event.clientId)
      : undefined) ??
    outgoing.find((m) => trimString(m.rumorId) === event.messageId);
  if (!row) return FOR_NOW;
  if ((row.status ?? "sent") !== "pending") return NO_WRITE;
  const written = ctx.updateLocalNostrMessage(trimString(row.id), {
    status: "sent",
    ...(trimString(row.rumorId)
      ? {}
      : { rumorId: event.editOf ?? event.messageId }),
  });
  ctx.logPayStep("message-ack", {
    contactId: trimString(row.contactId),
    clientId: event.clientId,
    rumorId: event.messageId,
  });
  return written;
};

export const applyChatMessageDeletion = (
  event: ChatMessageDeleted | OwnChatMessageDeletionConfirmed,
  ctx: ChatInboxContext,
): Promise<WriteOutcome> => {
  const byPeer = event._tag === "ChatMessageDeleted";
  const peer = byPeer ? event.from : event.to;
  if (byPeer && ctx.isBlockedPubkey(peer)) return FOR_NOW;
  if (ctx.identitySinceSec !== null && event.sentAt < ctx.identitySinceSec)
    return NO_WRITE;
  const contactId = ctx.resolveContactId(peer) ?? buildUnknownContactId(peer);
  if (!contactId) return NO_WRITE;

  const matches = ctx.messages.filter(
    (m) =>
      (trimString(m.contactId) === contactId ||
        isIncomingFrom(m, contactId, peer)) &&
      (trimString(m.rumorId) === event.deleteOf ||
        trimString(m.editedFromId) === event.deleteOf),
  );
  if (!matches.length) {
    if (!byPeer) return FOR_NOW;
    if (ctx.visibleSinceSec !== null && event.sentAt < ctx.visibleSinceSec)
      return FOR_NOW;
    reportAppLog({
      tag: "messages.deletedBeforeArrival",
      summary:
        "Kept a placeholder for a message the peer deleted before it arrived",
      links: {
        rumor: event.deletionId,
        message: event.deleteOf,
        pubkey: event.from,
      },
      payload: null,
    });
    return ctx.appendLocalNostrMessage({
      contactId,
      direction: "in",
      content: DELETED_MESSAGE_CONTENT,
      wrapId: event.deleteOf,
      rumorId: event.deleteOf,
      pubkey: event.from,
      createdAtSec: event.sentAt,
      deletedAtSec: event.sentAt,
      status: "sent",
    }).written;
  }
  const targets = matches.filter(
    (m) => !isDeletedMessage(m) && !carriesPayment(m.content),
  );
  if (!targets.length)
    return allWrites(matches.map((m) => ctx.writtenOf(trimString(m.id))));
  reportAppLog({
    tag: byPeer ? "messages.deletedByPeer" : "messages.deletionConfirmed",
    summary: byPeer
      ? "Replaced a message the peer deleted with a placeholder"
      : "Replaced a message deleted from another device with a placeholder",
    links: { rumor: event.deletionId, message: event.deleteOf, pubkey: peer },
    payload: { deleted: targets.length },
  });
  return allWrites(targets.map((m) => ctx.markLocalNostrMessageDeleted(m)));
};
