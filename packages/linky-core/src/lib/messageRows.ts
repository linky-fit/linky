import * as LS from "@linky-fit/linksync";
import type { Pubkey } from "@linky-fit/linkstr";
import type * as T from "../types/appTypes";
import * as V from "../utils/validation";
import type * as MU from "./messageUpdates";
type Mut<X> = { -readonly [K in keyof X]: X[K] };
type Msg = T.LocalNostrMessage;
type NewM = T.NewLocalNostrMessage;
type Src = Partial<Record<keyof Msg, unknown>> & { createdAt?: string };
const tr = V.trimString;
const ne = V.asNonEmptyString;
const txt = (v: unknown) => (typeof v === "string" ? v : "");
const dir = (v: unknown): "in" | "out" | null =>
  tr(v) === "in" ? "in" : tr(v) === "out" ? "out" : null;
const stat = (v: unknown): "pending" | "sent" =>
  tr(v) === "pending" ? "pending" : "sent";
const pos = (v: unknown, fb: number) => {
  const n = Math.trunc(Number(v ?? 0));
  return Number.isFinite(n) && n > 0 ? n : fb;
};
const vpos = (v: number) => (Number.isSafeInteger(v) && v > 0 ? v : undefined);
const lim = (v: string | null | undefined, max?: number) =>
  typeof v === "string" &&
  v.length > 0 &&
  (max === undefined || v.length <= max)
    ? v
    : undefined;
const opt = (v: string | null | undefined, max?: number) =>
  ne(v) === null ? undefined : lim(v, max);
const pat = (v: string | null | undefined, max?: number) =>
  v === undefined ? undefined : v === null ? null : lim(v, max);
const now = () => Math.ceil(Date.now() / 1000);
export const isSqliteTrueish = (v: unknown): boolean =>
  v === true || v === 1 || v === "1" || tr(v).toLowerCase() === "true";
export const contactIdByConversationId = (
  convs: ReadonlyArray<LS.ConversationRecord>,
  contacts: ReadonlyArray<{ readonly id: LS.ContactId }>,
): ReadonlyMap<string, string> => {
  const m = new Map<string, string>();
  for (const c of contacts) m.set(LS.directConversationIdFor(c.id), c.id);
  for (const c of convs) if (c.contactId !== null) m.set(c.id, c.contactId);
  return m;
};
const buildLocal = (
  s: Src,
  id: string,
  contactId: string,
  direction: "in" | "out",
  content: string,
  wrapId: string,
  db: boolean,
): Msg => {
  const st = tr(s.status);
  const cid = ne(s.clientId);
  const n = now();
  const fl = (v: unknown) => (db ? isSqliteTrueish(v) : Boolean(v));
  const ts = (v: unknown) =>
    db ? (v === null ? null : pos(v, n)) : v ? pos(v, n) : null;
  const status: { status?: "pending" | "sent" } = db
    ? st === "pending" || st === "sent"
      ? { status: st }
      : {}
    : { status: stat(s.status) };
  return {
    id,
    contactId,
    direction,
    content,
    wrapId,
    ...status,
    ...(db && s.createdAt !== undefined ? { createdAt: s.createdAt } : {}),
    rumorId: ne(s.rumorId),
    pubkey: tr(s.pubkey),
    createdAtSec: pos(s.createdAtSec, n),
    localOnly: fl(s.localOnly),
    replyToId: ne(s.replyToId),
    replyToContent: ne(s.replyToContent),
    rootMessageId: ne(s.rootMessageId),
    editedAtSec: ts(s.editedAtSec),
    editedFromId: ne(s.editedFromId),
    isEdited: fl(s.isEdited),
    originalContent: ne(s.originalContent),
    deletedAtSec: ts(s.deletedAtSec),
    ...(cid ? { clientId: cid } : {}),
  };
};
export const toLocalNostrMessage = (
  r: Omit<LS.MessageRecord, "conversationId">,
  cid: string | undefined,
): Msg | null => {
  const d = dir(r.direction);
  const c = txt(r.content);
  const w = tr(r.wrapId);
  return cid && d && c.trim() && w
    ? buildLocal(r, r.id, cid, d, c, w, true)
    : null;
};
export const localMessageFrom = (m: NewM, id: string, w: string): Msg =>
  buildLocal(m, id, tr(m.contactId), m.direction, txt(m.content), w, false);
export const normalizeLegacyLocalMessage = (
  r: Record<string, unknown>,
): Msg | null => {
  const cid = tr(r.contactId);
  const d = dir(r.direction);
  const c = txt(r.content);
  if (!cid || !d || !c.trim()) return null;
  const id = tr(r.id) || V.makeLocalId();
  const w = tr(r.wrapId) || `legacy:${V.makeLocalId()}`;
  return buildLocal({ ...r, deletedAtSec: null }, id, cid, d, c, w, false);
};
export const toLocalNostrReaction = (
  r: LS.ReactionRecord,
): T.LocalNostrReaction | null => {
  const messageId = tr(r.messageId);
  const reactorPubkey = tr(r.reactorPubkey);
  const emoji = txt(r.emoji).trim();
  const wrapId = tr(r.wrapId);
  if (!messageId || !reactorPubkey || !emoji || !wrapId) return null;
  const cid = ne(r.clientId);
  return {
    id: r.id,
    messageId,
    reactorPubkey,
    emoji,
    wrapId,
    createdAtSec: pos(r.createdAtSec, now()),
    status: stat(r.status),
    ...(cid ? { clientId: cid } : {}),
  };
};
const K1K = [
  "rumorId",
  "pubkey",
  "clientId",
  "replyToId",
  "rootMessageId",
  "editedFromId",
] as const;
const KTX = ["replyToContent", "originalContent"] as const;
const K100 = ["isEdited", "localOnly", "status"] as const;
const cpOpt = <K extends string>(
  dst: Partial<Record<K, string | null | undefined>>,
  src: Partial<Record<K, string | null | undefined>>,
  ks: readonly K[],
  max?: number,
) => {
  for (const k of ks) {
    const v = opt(src[k], max);
    if (v) dst[k] = v;
  }
};
const cpPat = <K extends string>(
  dst: Partial<Record<K, string | null | undefined>>,
  src: Partial<Record<K, string | null | undefined>>,
  ks: readonly K[],
  max?: number,
) => {
  for (const k of ks) {
    const v = pat(src[k], max);
    if (v !== undefined) dst[k] = v;
  }
};
const toContent = (m: NewM, w: string) => {
  const d = dir(m.direction);
  const c = lim(txt(m.content));
  const wrapId = lim(w, 1000);
  const at = vpos(pos(m.createdAtSec, now()));
  if (!d || !c?.trim() || !wrapId || !at) return null;
  const row: Mut<Omit<LS.MessageInsert, "id" | "conversationId">> = {
    direction: d,
    content: c,
    wrapId,
    createdAtSec: at,
    status: stat(m.status),
  };
  cpOpt(row, m, K1K, 1000);
  cpOpt(row, m, KTX);
  if (m.localOnly) row.localOnly = "1";
  if (m.isEdited) row.isEdited = "1";
  const ed = m.editedAtSec ? vpos(pos(m.editedAtSec, at)) : undefined;
  const del = m.deletedAtSec ? vpos(pos(m.deletedAtSec, at)) : undefined;
  if (ed) row.editedAtSec = ed;
  if (del) row.deletedAtSec = del;
  return row;
};
export const toMessageWriteRow = (
  id: LS.MessageId,
  cid: LS.ConversationId,
  m: NewM,
  w: string,
): LS.MessageInsert | null => {
  const c = toContent(m, w);
  return c && { ...c, id, conversationId: cid };
};
export const toUnknownSenderWriteRow = (
  id: LS.MessageId,
  peer: Pubkey,
  m: NewM,
  w: string,
): LS.UnknownSenderMessageInsert | null => {
  const c = toContent(m, w);
  const p = lim(peer, 1000);
  return c && p ? { ...c, id, peerPubkey: p } : null;
};
export const toReactionWriteRow = (
  id: LS.ReactionId,
  cid: LS.ConversationId,
  r: T.NewLocalNostrReaction,
  w: string,
): LS.ReactionInsert | null => {
  const messageId = opt(r.messageId, 1000);
  const reactorPubkey = opt(r.reactorPubkey, 1000);
  const emoji = opt(txt(r.emoji).trim(), 100);
  const wrapId = lim(w, 1000);
  const at = vpos(pos(r.createdAtSec, now()));
  if (!messageId || !reactorPubkey || !emoji || !wrapId || !at) return null;
  const c = opt(r.clientId, 1000);
  return {
    id,
    conversationId: cid,
    messageId,
    reactorPubkey,
    emoji,
    wrapId,
    createdAtSec: at,
    status: stat(r.status),
    ...(c ? { clientId: c } : {}),
  };
};
export const toMessagePatch = (
  p: MU.NostrMessageUpdatePayload,
): LS.MessagePatch => {
  const o: Mut<LS.MessagePatch> = {};
  cpPat(o, p, K1K, 1000);
  cpPat(o, p, KTX);
  cpPat(o, p, K100, 100);
  cpOpt(o, p, ["content"]);
  cpOpt(o, p, ["wrapId"], 1000);
  const at = p.createdAtSec !== undefined ? vpos(p.createdAtSec) : undefined;
  if (at) o.createdAtSec = at;
  if (p.editedAtSec !== undefined)
    o.editedAtSec =
      p.editedAtSec === null ? null : (vpos(p.editedAtSec) ?? null);
  return o;
};
export const toReactionPatch = (
  p: MU.NostrReactionUpdatePayload,
): LS.ReactionPatch => {
  const o: Mut<LS.ReactionPatch> = {};
  cpPat(o, p, ["clientId"], 1000);
  cpOpt(o, p, ["messageId", "reactorPubkey", "wrapId"], 1000);
  cpOpt(o, p, ["emoji", "status"], 100);
  return o;
};
