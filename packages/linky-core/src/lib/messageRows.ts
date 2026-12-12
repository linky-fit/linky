import {
  directConversationIdFor,
  type ContactId,
  type ConversationId,
  type ConversationRecord,
  type MessageId,
  type MessageInsert,
  type MessagePatch,
  type MessageRecord,
  type ReactionId,
  type ReactionInsert,
  type ReactionPatch,
  type ReactionRecord,
  type UnknownSenderMessageInsert,
} from "@linky-fit/linksync";
import type { Pubkey } from "@linky-fit/linkstr";
import type {
  LocalNostrMessage,
  LocalNostrReaction,
  NewLocalNostrMessage,
  NewLocalNostrReaction,
} from "../types/appTypes";
import { asNonEmptyString, makeLocalId, trimString } from "../utils/validation";
import type {
  NostrMessageUpdatePayload,
  NostrReactionUpdatePayload,
} from "./messageUpdates";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const toText = (v: unknown): string => (typeof v === "string" ? v : "");
const toDir = (v: unknown): "in" | "out" | null => {
  const s = trimString(v);
  return s === "in" || s === "out" ? s : null;
};
const toStatus = (v: unknown): "pending" | "sent" =>
  trimString(v) === "pending" ? "pending" : "sent";
const toPosInt = (v: unknown, fallback: number): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) && Math.trunc(n) > 0 ? Math.trunc(n) : fallback;
};
const validPosInt = (v: number): number | undefined =>
  Number.isSafeInteger(v) && v > 0 ? v : undefined;
const nonEmpty = (
  v: string | null | undefined,
  max?: number,
): string | undefined =>
  typeof v === "string" &&
  v.length > 0 &&
  (max === undefined || v.length <= max)
    ? v
    : undefined;
const optText = (
  v: string | null | undefined,
  max?: number,
): string | undefined =>
  asNonEmptyString(v) === null ? undefined : nonEmpty(v, max);
const textPatch = (
  v: string | null | undefined,
  max?: number,
): string | null | undefined =>
  v === undefined ? undefined : v === null ? null : nonEmpty(v, max);
const nowSec = (): number => Math.ceil(Date.now() / 1000);

export const isSqliteTrueish = (v: unknown): boolean =>
  v === true || v === 1 || v === "1" || trimString(v).toLowerCase() === "true";

export const contactIdByConversationId = (
  conversations: ReadonlyArray<ConversationRecord>,
  contacts: ReadonlyArray<{ readonly id: ContactId }>,
): ReadonlyMap<string, string> => {
  const map = new Map<string, string>();
  for (const c of contacts) map.set(directConversationIdFor(c.id), c.id);
  for (const c of conversations)
    if (c.contactId !== null) map.set(c.id, c.contactId);
  return map;
};

export const toLocalNostrMessage = (
  row: Omit<MessageRecord, "conversationId">,
  contactId: string | undefined,
): LocalNostrMessage | null => {
  const direction = toDir(row.direction);
  const content = toText(row.content);
  const wrapId = trimString(row.wrapId);
  if (!contactId || !direction || !content.trim() || !wrapId) return null;
  const st = trimString(row.status);
  const clientId = asNonEmptyString(row.clientId);
  return {
    id: row.id,
    contactId,
    direction,
    content,
    wrapId,
    rumorId: asNonEmptyString(row.rumorId),
    pubkey: trimString(row.pubkey),
    createdAt: row.createdAt,
    createdAtSec: toPosInt(row.createdAtSec, nowSec()),
    ...(st === "pending" || st === "sent" ? { status: st } : {}),
    localOnly: isSqliteTrueish(row.localOnly),
    replyToId: asNonEmptyString(row.replyToId),
    replyToContent: asNonEmptyString(row.replyToContent),
    rootMessageId: asNonEmptyString(row.rootMessageId),
    editedAtSec:
      row.editedAtSec === null ? null : toPosInt(row.editedAtSec, nowSec()),
    editedFromId: asNonEmptyString(row.editedFromId),
    isEdited: isSqliteTrueish(row.isEdited),
    originalContent: asNonEmptyString(row.originalContent),
    deletedAtSec:
      row.deletedAtSec === null ? null : toPosInt(row.deletedAtSec, nowSec()),
    ...(clientId ? { clientId } : {}),
  };
};

export const toLocalNostrReaction = (
  row: ReactionRecord,
): LocalNostrReaction | null => {
  const messageId = trimString(row.messageId);
  const reactorPubkey = trimString(row.reactorPubkey);
  const emoji = toText(row.emoji).trim();
  const wrapId = trimString(row.wrapId);
  if (!messageId || !reactorPubkey || !emoji || !wrapId) return null;
  const clientId = asNonEmptyString(row.clientId);
  return {
    id: row.id,
    messageId,
    reactorPubkey,
    emoji,
    wrapId,
    createdAtSec: toPosInt(row.createdAtSec, nowSec()),
    status: toStatus(row.status),
    ...(clientId ? { clientId } : {}),
  };
};

export const localMessageFrom = (
  m: NewLocalNostrMessage,
  id: string,
  wrapId: string,
): LocalNostrMessage => {
  const clientId = asNonEmptyString(m.clientId);
  return {
    id,
    contactId: trimString(m.contactId),
    direction: m.direction,
    content: toText(m.content),
    wrapId,
    rumorId: asNonEmptyString(m.rumorId),
    pubkey: trimString(m.pubkey),
    createdAtSec: toPosInt(m.createdAtSec, nowSec()),
    status: toStatus(m.status),
    localOnly: Boolean(m.localOnly),
    replyToId: asNonEmptyString(m.replyToId),
    replyToContent: asNonEmptyString(m.replyToContent),
    rootMessageId: asNonEmptyString(m.rootMessageId),
    editedAtSec: m.editedAtSec ? toPosInt(m.editedAtSec, nowSec()) : null,
    editedFromId: asNonEmptyString(m.editedFromId),
    isEdited: Boolean(m.isEdited),
    originalContent: asNonEmptyString(m.originalContent),
    deletedAtSec: m.deletedAtSec ? toPosInt(m.deletedAtSec, nowSec()) : null,
    ...(clientId ? { clientId } : {}),
  };
};

export const normalizeLegacyLocalMessage = (
  row: Record<string, unknown>,
): LocalNostrMessage | null => {
  const contactId = trimString(row.contactId);
  const direction = toDir(row.direction);
  const content = toText(row.content);
  if (!contactId || !direction || !content.trim()) return null;
  const clientId = asNonEmptyString(row.clientId);
  return localMessageFrom(
    {
      contactId,
      direction,
      content,
      wrapId: trimString(row.wrapId),
      rumorId: asNonEmptyString(row.rumorId),
      pubkey: trimString(row.pubkey),
      createdAtSec: toPosInt(row.createdAtSec, nowSec()),
      status: toStatus(row.status),
      localOnly: Boolean(row.localOnly),
      replyToId: asNonEmptyString(row.replyToId),
      replyToContent: asNonEmptyString(row.replyToContent),
      rootMessageId: asNonEmptyString(row.rootMessageId),
      editedAtSec: row.editedAtSec ? toPosInt(row.editedAtSec, nowSec()) : null,
      editedFromId: asNonEmptyString(row.editedFromId),
      isEdited: Boolean(row.isEdited),
      originalContent: asNonEmptyString(row.originalContent),
      ...(clientId ? { clientId } : {}),
    },
    trimString(row.id) || makeLocalId(),
    trimString(row.wrapId) || `legacy:${makeLocalId()}`,
  );
};

type MessageContent = Omit<MessageInsert, "id" | "conversationId">;

const toMessageContent = (
  m: NewLocalNostrMessage,
  wrapIdText: string,
): MessageContent | null => {
  const direction = toDir(m.direction);
  const content = nonEmpty(toText(m.content));
  const wrapId = nonEmpty(wrapIdText, 1000);
  const createdAtSec = validPosInt(toPosInt(m.createdAtSec, nowSec()));
  if (!direction || !content?.trim() || !wrapId || !createdAtSec) return null;
  const row: Mutable<MessageContent> = {
    direction,
    content,
    wrapId,
    createdAtSec,
    status: toStatus(m.status),
  };
  for (const k of [
    "rumorId",
    "pubkey",
    "clientId",
    "replyToId",
    "rootMessageId",
    "editedFromId",
  ] as const) {
    const v = optText(m[k], 1000);
    if (v) row[k] = v;
  }
  for (const k of ["replyToContent", "originalContent"] as const) {
    const v = optText(m[k]);
    if (v) row[k] = v;
  }
  if (m.localOnly) row.localOnly = "1";
  if (m.isEdited) row.isEdited = "1";
  const editedAt = m.editedAtSec
    ? validPosInt(toPosInt(m.editedAtSec, createdAtSec))
    : undefined;
  if (editedAt) row.editedAtSec = editedAt;
  const deletedAt = m.deletedAtSec
    ? validPosInt(toPosInt(m.deletedAtSec, createdAtSec))
    : undefined;
  if (deletedAt) row.deletedAtSec = deletedAt;
  return row;
};

export const toMessageWriteRow = (
  id: MessageId,
  conversationId: ConversationId,
  message: NewLocalNostrMessage,
  wrapIdText: string,
): MessageInsert | null => {
  const c = toMessageContent(message, wrapIdText);
  return c && { ...c, id, conversationId };
};

export const toUnknownSenderWriteRow = (
  id: MessageId,
  peerPubkey: Pubkey,
  message: NewLocalNostrMessage,
  wrapIdText: string,
): UnknownSenderMessageInsert | null => {
  const c = toMessageContent(message, wrapIdText);
  const peer = nonEmpty(peerPubkey, 1000);
  return c && peer ? { ...c, id, peerPubkey: peer } : null;
};

export const toReactionWriteRow = (
  id: ReactionId,
  conversationId: ConversationId,
  r: NewLocalNostrReaction,
  wrapIdText: string,
): ReactionInsert | null => {
  const messageId = optText(r.messageId, 1000);
  const reactorPubkey = optText(r.reactorPubkey, 1000);
  const emoji = optText(toText(r.emoji).trim(), 100);
  const wrapId = nonEmpty(wrapIdText, 1000);
  const createdAtSec = validPosInt(toPosInt(r.createdAtSec, nowSec()));
  if (!messageId || !reactorPubkey || !emoji || !wrapId || !createdAtSec)
    return null;
  const clientId = optText(r.clientId, 1000);
  return {
    id,
    conversationId,
    messageId,
    reactorPubkey,
    emoji,
    wrapId,
    createdAtSec,
    status: toStatus(r.status),
    ...(clientId ? { clientId } : {}),
  };
};

export const toMessagePatch = (p: NostrMessageUpdatePayload): MessagePatch => {
  const patch: Mutable<MessagePatch> = {};
  for (const k of [
    "clientId",
    "editedFromId",
    "pubkey",
    "replyToId",
    "rootMessageId",
    "rumorId",
  ] as const) {
    const v = textPatch(p[k], 1000);
    if (v !== undefined) patch[k] = v;
  }
  for (const k of ["originalContent", "replyToContent"] as const) {
    const v = textPatch(p[k]);
    if (v !== undefined) patch[k] = v;
  }
  for (const k of ["isEdited", "localOnly", "status"] as const) {
    const v = textPatch(p[k], 100);
    if (v !== undefined) patch[k] = v;
  }
  const content = optText(p.content);
  if (content) patch.content = content;
  const wrapId = optText(p.wrapId, 1000);
  if (wrapId) patch.wrapId = wrapId;
  if (p.createdAtSec !== undefined) {
    const v = validPosInt(p.createdAtSec);
    if (v) patch.createdAtSec = v;
  }
  if (p.editedAtSec !== undefined)
    patch.editedAtSec =
      p.editedAtSec === null ? null : (validPosInt(p.editedAtSec) ?? null);
  return patch;
};

export const toReactionPatch = (
  p: NostrReactionUpdatePayload,
): ReactionPatch => {
  const patch: Mutable<ReactionPatch> = {};
  const clientId = textPatch(p.clientId, 1000);
  if (clientId !== undefined) patch.clientId = clientId;
  for (const k of ["messageId", "reactorPubkey", "wrapId"] as const) {
    const v = optText(p[k], 1000);
    if (v) patch[k] = v;
  }
  for (const k of ["emoji", "status"] as const) {
    const v = optText(p[k], 100);
    if (v) patch[k] = v;
  }
  return patch;
};
