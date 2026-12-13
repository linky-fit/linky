import type * as T from "../types/appTypes";
import { nowSeconds } from "../utils/time";
import { asNonEmptyString as ne, trimString as tr } from "../utils/validation";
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
type MsgStr = Exclude<
  keyof NostrMessageUpdatePayload,
  "id" | "createdAtSec" | "editedAtSec"
>;
type MsgFields = Readonly<
  Record<MsgStr, string | null> &
    Record<"createdAtSec" | "deletedAtSec" | "editedAtSec", number | null>
>;
type ReactFields = Readonly<
  Record<Exclude<keyof NostrReactionUpdatePayload, "id">, string | null>
>;
const pos = (v: unknown, fb: number) => {
  const n = Math.trunc(Number(v ?? 0));
  return Number.isFinite(n) && n > 0 ? n : fb;
};
const st = (v: unknown): "pending" | "sent" =>
  v === "pending" ? "pending" : "sent";
const PLAIN = new Set(["content", "originalContent", "replyToContent"]);
const MSG_TXT = [
  "pubkey",
  "content",
  "clientId",
  "rumorId",
  "replyToId",
  "replyToContent",
  "rootMessageId",
  "editedFromId",
  "originalContent",
] as const;
const RX_TXT = [
  "messageId",
  "reactorPubkey",
  "emoji",
  "wrapId",
  "clientId",
] as const;
export const buildMessageUpdate = (
  id: string,
  u: Parameters<T.UpdateLocalNostrMessage>[1],
  cur: MsgFields,
): NostrMessageUpdatePayload | null => {
  const p: NostrMessageUpdatePayload = { id };
  const cw = ne(cur.wrapId) ?? "";
  const cs = st(cur.status);
  if (u.wrapId !== undefined) {
    const nw = tr(u.wrapId);
    const ns = u.status !== undefined ? st(u.status) : cs;
    if (nw && nw !== cw && !(cw && !cw.startsWith("pending:") && ns === "sent"))
      p.wrapId = nw;
  }
  if (u.status !== undefined && st(u.status) !== cs) p.status = st(u.status);
  const del = isDeletedMessage(cur);
  for (const f of MSG_TXT) {
    if (u[f] === undefined || (del && PLAIN.has(f))) continue;
    const nxt = f === "content" ? u[f] : ne(u[f]);
    if (nxt?.trim() && nxt !== (ne(cur[f]) ?? "")) p[f] = nxt;
  }
  for (const f of ["localOnly", "isEdited"] as const)
    if (u[f] && !isSqliteTrueish(cur[f])) p[f] = "1";
  if (u.createdAtSec !== undefined) {
    const n = pos(u.createdAtSec, nowSeconds());
    if (n !== (cur.createdAtSec ?? 0)) p.createdAtSec = n;
  }
  if (u.editedAtSec) {
    const n = pos(u.editedAtSec, nowSeconds());
    if (n !== cur.editedAtSec) p.editedAtSec = n;
  }
  return Object.keys(p).length > 1 ? p : null;
};
export const buildReactionUpdate = (
  id: string,
  u: Parameters<T.UpdateLocalNostrReaction>[1],
  cur: ReactFields,
): NostrReactionUpdatePayload | null => {
  const p: NostrReactionUpdatePayload = { id };
  for (const f of RX_TXT) {
    if (u[f] === undefined) continue;
    const nxt = ne(u[f]);
    if (nxt && nxt !== ne(cur[f])) p[f] = nxt;
  }
  if (u.status !== undefined && st(u.status) !== st(cur.status))
    p.status = st(u.status);
  return Object.keys(p).length > 1 ? p : null;
};
