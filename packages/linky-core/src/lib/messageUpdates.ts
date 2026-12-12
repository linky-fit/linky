import type {
  UpdateLocalNostrMessage,
  UpdateLocalNostrReaction,
} from "../types/appTypes";
import { nowSeconds } from "../utils/time";
import { asNonEmptyString, trimString } from "../utils/validation";
import { isDeletedMessage } from "./deletedMessage";
import { isSqliteTrueish } from "./messageRows";

export interface NostrMessageUpdatePayload {
  clientId?: string | null;
  content?: string;
  createdAtSec?: number;
  editedAtSec?: number | null;
  editedFromId?: string | null;
  id: string;
  isEdited?: string | null;
  localOnly?: string | null;
  originalContent?: string | null;
  pubkey?: string | null;
  replyToContent?: string | null;
  replyToId?: string | null;
  rootMessageId?: string | null;
  rumorId?: string | null;
  status?: "pending" | "sent";
  wrapId?: string;
}

export interface NostrReactionUpdatePayload {
  clientId?: string | null;
  emoji?: string;
  id: string;
  messageId?: string;
  reactorPubkey?: string;
  status?: "pending" | "sent";
  wrapId?: string;
}

type StoredMessageFields = Readonly<
  Record<
    | "clientId"
    | "content"
    | "editedFromId"
    | "isEdited"
    | "localOnly"
    | "originalContent"
    | "pubkey"
    | "replyToContent"
    | "replyToId"
    | "rootMessageId"
    | "rumorId"
    | "status"
    | "wrapId",
    string | null
  > &
    Record<"createdAtSec" | "deletedAtSec" | "editedAtSec", number | null>
>;

type StoredReactionFields = Readonly<
  Record<
    "clientId" | "emoji" | "messageId" | "reactorPubkey" | "status" | "wrapId",
    string | null
  >
>;

const posInt = (v: unknown, fb: number): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) && Math.trunc(n) > 0 ? Math.trunc(n) : fb;
};
const toStatus = (v: unknown): "pending" | "sent" =>
  v === "pending" ? "pending" : "sent";
const PLAINTEXT = new Set(["content", "originalContent", "replyToContent"]);

export const buildMessageUpdate = (
  id: string,
  updates: Parameters<UpdateLocalNostrMessage>[1],
  current: StoredMessageFields,
): NostrMessageUpdatePayload | null => {
  const payload: NostrMessageUpdatePayload = { id };
  const curWrap = asNonEmptyString(current.wrapId) ?? "";
  const curStatus = toStatus(current.status);
  if (updates.wrapId !== undefined) {
    const next = trimString(updates.wrapId);
    const nextStatus =
      updates.status !== undefined ? toStatus(updates.status) : curStatus;
    const keepSent =
      curWrap && !curWrap.startsWith("pending:") && nextStatus === "sent";
    if (next && next !== curWrap && !keepSent) payload.wrapId = next;
  }
  if (updates.status !== undefined && toStatus(updates.status) !== curStatus)
    payload.status = toStatus(updates.status);
  const deleted = isDeletedMessage(current);
  for (const field of [
    "pubkey",
    "content",
    "clientId",
    "rumorId",
    "replyToId",
    "replyToContent",
    "rootMessageId",
    "editedFromId",
    "originalContent",
  ] as const) {
    if (updates[field] === undefined || (deleted && PLAINTEXT.has(field)))
      continue;
    const next =
      field === "content" ? updates[field] : asNonEmptyString(updates[field]);
    if (next?.trim() && next !== (asNonEmptyString(current[field]) ?? ""))
      payload[field] = next;
  }
  for (const field of ["localOnly", "isEdited"] as const) {
    if (updates[field] && !isSqliteTrueish(current[field]))
      payload[field] = "1";
  }
  if (updates.createdAtSec !== undefined) {
    const next = posInt(updates.createdAtSec, nowSeconds());
    if (next !== (current.createdAtSec ?? 0)) payload.createdAtSec = next;
  }
  if (updates.editedAtSec) {
    const next = posInt(updates.editedAtSec, nowSeconds());
    if (next !== current.editedAtSec) payload.editedAtSec = next;
  }
  return Object.keys(payload).length > 1 ? payload : null;
};

export const buildReactionUpdate = (
  id: string,
  updates: Parameters<UpdateLocalNostrReaction>[1],
  current: StoredReactionFields,
): NostrReactionUpdatePayload | null => {
  const payload: NostrReactionUpdatePayload = { id };
  for (const field of [
    "messageId",
    "reactorPubkey",
    "emoji",
    "wrapId",
    "clientId",
  ] as const) {
    if (updates[field] === undefined) continue;
    const next = asNonEmptyString(updates[field]);
    if (next && next !== asNonEmptyString(current[field]))
      payload[field] = next;
  }
  if (
    updates.status !== undefined &&
    toStatus(updates.status) !== toStatus(current.status)
  )
    payload.status = toStatus(updates.status);
  return Object.keys(payload).length > 1 ? payload : null;
};
