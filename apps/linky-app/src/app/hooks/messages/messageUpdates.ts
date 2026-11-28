import type {
  UpdateLocalNostrMessage,
  UpdateLocalNostrReaction,
} from "@linky-fit/linky-core/types/appTypes";
import {
  asNonEmptyString,
  trimString,
} from "@linky-fit/linky-core/utils/validation";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { isDeletedMessage } from "../../lib/deletedMessage";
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

/** The columns of a stored message an update compares against. */
export interface StoredMessageFields {
  readonly clientId: string | null;
  readonly content: string | null;
  readonly createdAtSec: number | null;
  readonly deletedAtSec: number | null;
  readonly editedAtSec: number | null;
  readonly editedFromId: string | null;
  readonly isEdited: string | null;
  readonly localOnly: string | null;
  readonly originalContent: string | null;
  readonly pubkey: string | null;
  readonly replyToContent: string | null;
  readonly replyToId: string | null;
  readonly rootMessageId: string | null;
  readonly rumorId: string | null;
  readonly status: string | null;
  readonly wrapId: string | null;
}

/** The columns of a stored reaction an update compares against. */
export interface StoredReactionFields {
  readonly clientId: string | null;
  readonly emoji: string | null;
  readonly messageId: string | null;
  readonly reactorPubkey: string | null;
  readonly status: string | null;
  readonly wrapId: string | null;
}

const positiveInt = (value: unknown, fallback: number): number => {
  const numeric = Number(value ?? 0);
  return Number.isFinite(numeric) && Math.trunc(numeric) > 0
    ? Math.trunc(numeric)
    : fallback;
};
const status = (value: unknown): "pending" | "sent" =>
  value === "pending" ? "pending" : "sent";

const MESSAGE_TEXT_FIELDS = [
  "pubkey",
  "content",
  "clientId",
  "rumorId",
  "replyToId",
  "replyToContent",
  "rootMessageId",
  "editedFromId",
  "originalContent",
] satisfies readonly (keyof StoredMessageFields)[];
const MESSAGE_PLAINTEXT_FIELDS: ReadonlySet<keyof StoredMessageFields> =
  new Set(["content", "originalContent", "replyToContent"]);
const MESSAGE_BOOLEAN_FIELDS = [
  "localOnly",
  "isEdited",
] satisfies readonly (keyof StoredMessageFields)[];
const REACTION_TEXT_FIELDS = [
  "messageId",
  "reactorPubkey",
  "emoji",
  "wrapId",
  "clientId",
] satisfies readonly (keyof StoredReactionFields)[];

/** The columns of `updates` that differ from the stored row; null when nothing changes. */
export const buildMessageUpdate = (
  id: string,
  updates: Parameters<UpdateLocalNostrMessage>[1],
  current: StoredMessageFields,
): NostrMessageUpdatePayload | null => {
  const payload: NostrMessageUpdatePayload = { id };
  const currentWrapId = asNonEmptyString(current.wrapId) ?? "";
  const currentStatus = status(current.status);
  if (updates.wrapId !== undefined) {
    const next = trimString(updates.wrapId);
    const nextStatus =
      updates.status !== undefined ? status(updates.status) : currentStatus;
    const keepSentWrap =
      currentWrapId &&
      !currentWrapId.startsWith("pending:") &&
      nextStatus === "sent";
    if (next && next !== currentWrapId && !keepSentWrap) payload.wrapId = next;
  }
  if (updates.status !== undefined && status(updates.status) !== currentStatus)
    payload.status = status(updates.status);
  // An update queued before a deletion landed must not bring the text back.
  const deleted = isDeletedMessage(current);
  for (const field of MESSAGE_TEXT_FIELDS) {
    if (updates[field] === undefined) continue;
    if (deleted && MESSAGE_PLAINTEXT_FIELDS.has(field)) continue;
    const next =
      field === "content" ? updates[field] : asNonEmptyString(updates[field]);
    if (next?.trim() && next !== (asNonEmptyString(current[field]) ?? ""))
      payload[field] = next;
  }
  for (const field of MESSAGE_BOOLEAN_FIELDS) {
    if (updates[field] && !isSqliteTrueish(current[field]))
      payload[field] = "1";
  }
  if (updates.createdAtSec !== undefined) {
    const next = positiveInt(updates.createdAtSec, nowSeconds());
    if (next !== (current.createdAtSec ?? 0)) payload.createdAtSec = next;
  }
  if (updates.editedAtSec) {
    const next = positiveInt(updates.editedAtSec, nowSeconds());
    if (next !== current.editedAtSec) payload.editedAtSec = next;
  }
  return Object.keys(payload).length > 1 ? payload : null;
};

/** The columns of `updates` that differ from the stored row; null when nothing changes. */
export const buildReactionUpdate = (
  id: string,
  updates: Parameters<UpdateLocalNostrReaction>[1],
  current: StoredReactionFields,
): NostrReactionUpdatePayload | null => {
  const payload: NostrReactionUpdatePayload = { id };
  for (const field of REACTION_TEXT_FIELDS) {
    if (updates[field] === undefined) continue;
    const next = asNonEmptyString(updates[field]);
    if (next && next !== asNonEmptyString(current[field]))
      payload[field] = next;
  }
  if (
    updates.status !== undefined &&
    status(updates.status) !== status(current.status)
  )
    payload.status = status(updates.status);
  return Object.keys(payload).length > 1 ? payload : null;
};
