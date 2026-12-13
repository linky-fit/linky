import * as LSTR from "@linky-fit/linkstr";
import * as LS from "@linky-fit/linksync";
import type { OnchainTransferUpdate } from "@linky-fit/onchain-transfer";
import * as PP from "@linky-fit/proxy-payment";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { base64 } from "@scure/base";
import { Option as O, Schema as S } from "effect";
import { diag } from "../diagnostics";
import type { I18nKey, Translate } from "../i18n/index";
import { reportAppLog } from "../inspector";
import type { KeyValuePort as KV } from "../platform";
import type { PushToastOptions } from "../state/shell";
import * as T from "../utils";
import * as Conta from "./contacts";
import { allWrites, FOR_NOW, NO_WRITE, type WriteOutcome } from "./misc";
import { REACTION_EMOJIS } from "./reactionEmojis";
import * as BL from "./wallet";
type Arr<T> = readonly T[];
type Msg = T.LocalNostrMessage;
type Rx = T.LocalNostrReaction;
type Pk = LSTR.Pubkey;
type OptStr = string | null | undefined;
const { trimString: tr, asNonEmptyString: ne } = T;
export const DELETED_MESSAGE_CONTENT = "[deleted]";
export const isDeletedMessage = (m: {
  readonly deletedAtSec?: number | null | undefined;
}) => (m.deletedAtSec ?? 0) > 0;
const TYPE_V1 = "linky.private_image.v1";
const PREFIX = "linky:image:v1:";
const PDF_TYPE = "application/pdf";
const enc = new TextEncoder();
const dec = new TextDecoder();
export interface PrivateImageMessagePayload {
  encryptedSha256: string;
  encryptedSize: number;
  encryptionAlgorithm: "aes-gcm";
  fileName?: string;
  fileType: string;
  height?: number;
  key: string;
  nonce: string;
  originalSha256: string;
  storageEncoding: "base64" | "raw";
  type: "linky.private_image.v1";
  url: string;
  width?: number;
}
export type PrivateImageSource = Omit<
  PrivateImageMessagePayload,
  "encryptionAlgorithm" | "fileName" | "height" | "type" | "width"
>;
const hexOrNull = (h: string) => {
  try {
    return hexToBytes(h.trim());
  } catch {
    return null;
  }
};
export const sha256Hex = (b: Uint8Array) => bytesToHex(sha256(b));
export const copyToArrayBuffer = (b: Uint8Array) => {
  const buf = new ArrayBuffer(b.byteLength);
  new Uint8Array(buf).set(b);
  return buf;
};
const sha256Async = async (b: Uint8Array) => {
  const sub = globalThis.crypto?.subtle;
  return typeof sub?.digest === "function"
    ? bytesToHex(
        new Uint8Array(await sub.digest("SHA-256", copyToArrayBuffer(b))),
      )
    : sha256Hex(b);
};
// JSI base64 globals on Hermes avoid stalling on multi-MB files.
const encB64 = (b: Uint8Array) => {
  const fn: unknown = Reflect.get(globalThis, "base64FromArrayBuffer");
  return typeof fn === "function"
    ? String(fn(copyToArrayBuffer(b), false))
    : base64.encode(b);
};
const decB64Url = (v: string) => {
  const fn: unknown = Reflect.get(globalThis, "base64ToArrayBuffer");
  if (typeof fn !== "function") return T.decodeBase64Url(v);
  const t = v.trim();
  if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(t)) return null;
  const std = t.replace(/-/g, "+").replace(/_/g, "/");
  const pad = std.length % 4;
  if (pad === 1) return null;
  try {
    const buf: unknown = fn(pad ? std + "=".repeat(4 - pad) : std, false);
    return buf instanceof ArrayBuffer ? new Uint8Array(buf) : null;
  } catch {
    return null;
  }
};
const aesKey = (raw: Uint8Array, u: "encrypt" | "decrypt") =>
  crypto.subtle.importKey(
    "raw",
    copyToArrayBuffer(raw),
    { name: "AES-GCM" },
    false,
    [u],
  );
const posInt = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.trunc(v) : null;
export const isPdfFileType = (t: string) => t === PDF_TYPE;
export const isPrivatePdfPayload = (p: PrivateImageMessagePayload) =>
  p.fileType === PDF_TYPE;
const ERR: Record<string, I18nKey> = {
  "chat-file-too-large": "chatPdfTooLarge",
  "chat-image-too-large": "chatImageTooLarge",
  "chat-image-unsupported": "chatAttachmentUnsupported",
};
export const chatAttachmentErrorKey = (e: unknown): I18nKey | null =>
  ERR[T.getUnknownErrorMessage(e, "")] ?? null;
export const serializePrivateImageMessage = (p: PrivateImageMessagePayload) =>
  `${PREFIX}${T.encodeBase64Url(
    enc.encode(
      JSON.stringify({
        a: "g",
        t: "i1",
        k: p.key,
        m: p.fileType,
        n: p.nonce,
        o: p.originalSha256,
        s: p.encryptedSize,
        u: p.url,
        x: p.encryptedSha256,
        ...(p.storageEncoding === "base64" ? { e: "b" } : {}),
        ...(p.fileName !== undefined ? { f: p.fileName } : {}),
        ...(p.height !== undefined ? { h: p.height } : {}),
        ...(p.width !== undefined ? { w: p.width } : {}),
      }),
    ),
  )}`;
export const privateImageMessageContent = (img: LSTR.PrivateImage) => {
  const { width, height, fileName, ...rest } = img;
  return serializePrivateImageMessage({
    ...rest,
    type: TYPE_V1,
    ...(width !== undefined && height !== undefined ? { width, height } : {}),
    ...(fileName !== undefined ? { fileName } : {}),
  });
};
const parseRecord = (
  r: Record<string, unknown>,
): PrivateImageMessagePayload | null => {
  const c = r.t === "i1";
  if (!c && r.type !== TYPE_V1) return null;
  const g = (s: string, f: string) => (c ? r[s] : r[f]);
  const url = ne(g("u", "url"));
  const fileType = ne(g("m", "fileType"));
  const alg = c ? (r.a === "g" ? "aes-gcm" : null) : ne(r.encryptionAlgorithm);
  const key = ne(g("k", "key"));
  const nonce = ne(g("n", "nonce"));
  const encSha = ne(g("x", "encryptedSha256"));
  const origSha = ne(g("o", "originalSha256"));
  const ev = g("e", "storageEncoding");
  const se =
    ev === "b" || ev === "base64"
      ? "base64"
      : ev === undefined || ev === "raw"
        ? "raw"
        : null;
  const sz = posInt(g("s", "encryptedSize"));
  const wv = g("w", "width");
  const hv = g("h", "height");
  const w = posInt(wv);
  const h = posInt(hv);
  const fileName = ne(g("f", "fileName"));
  if (
    !url ||
    !fileType ||
    alg !== "aes-gcm" ||
    !key ||
    !nonce ||
    !encSha ||
    !origSha
  )
    return null;
  if (!se || !sz || sz > 3 * 1024 * 1024) return null;
  if ((wv !== undefined || hv !== undefined) && (!w || !h)) return null;
  return {
    encryptedSha256: encSha.toLowerCase(),
    encryptedSize: sz,
    encryptionAlgorithm: alg,
    fileType,
    key: key.toLowerCase(),
    nonce: nonce.toLowerCase(),
    originalSha256: origSha.toLowerCase(),
    storageEncoding: se,
    type: TYPE_V1,
    url,
    ...(w && h ? { width: w, height: h } : {}),
    ...(fileName ? { fileName } : {}),
  };
};
export const parsePrivateImageMessage = (
  content: unknown,
): PrivateImageMessagePayload | null => {
  const text = ne(content);
  if (!text) return null;
  const raw = text.startsWith(PREFIX)
    ? T.decodeBase64Url(text.slice(PREFIX.length))
    : null;
  const json = raw ? dec.decode(raw) : text.startsWith("{") ? text : null;
  if (!json) return null;
  try {
    const p: unknown = JSON.parse(json);
    return T.isRecord(p) ? parseRecord(p) : null;
  } catch {
    return null;
  }
};
const readExact = async (res: Response, exp: number) => {
  const decl = Number(res.headers.get("content-length") ?? NaN);
  if (Number.isFinite(decl) && decl !== exp) return null;
  if (!res.body) {
    const b = new Uint8Array(await res.arrayBuffer());
    return b.byteLength === exp ? b : null;
  }
  const out = new Uint8Array(exp);
  let got = 0;
  const rd = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      if (got + value.byteLength > exp) return null;
      out.set(value, got);
      got += value.byteLength;
    }
  } finally {
    rd.releaseLock();
  }
  return got === exp ? out : null;
};
const decryptBytes = async (p: PrivateImageSource) => {
  const res = await fetch(p.url);
  if (!res.ok) throw new Error("chat-image-download-failed");
  const stored = await readExact(res, p.encryptedSize);
  if (!stored) throw new Error("chat-image-size-mismatch");
  if ((await sha256Async(stored)) !== p.encryptedSha256)
    throw new Error("chat-image-hash-mismatch");
  const ct =
    p.storageEncoding === "base64" ? decB64Url(dec.decode(stored)) : stored;
  if (!ct) throw new Error("chat-image-invalid-encoding");
  const key = hexOrNull(p.key);
  const nonce = hexOrNull(p.nonce);
  if (!key || !nonce) throw new Error("chat-image-invalid-key");
  const out = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: copyToArrayBuffer(nonce) },
      await aesKey(key, "decrypt"),
      copyToArrayBuffer(ct),
    ),
  );
  if ((await sha256Async(out)) !== p.originalSha256)
    throw new Error("chat-image-original-hash-mismatch");
  if (isPdfFileType(p.fileType) && dec.decode(out.subarray(0, 5)) !== "%PDF-")
    throw new Error("chat-file-not-pdf");
  return out;
};
export const decryptPrivateImageMessage = async (p: PrivateImageSource) =>
  new Blob([await decryptBytes(p)], { type: p.fileType });
export const decryptPrivateImageDataUri = async (p: PrivateImageSource) =>
  `data:${p.fileType};base64,${encB64(await decryptBytes(p))}`;
export const privateImagePreviewText = (
  t: Translate,
  p: PrivateImageMessagePayload,
) => (isPrivatePdfPayload(p) ? t("chatPdfMessage") : t("chatImageMessage"));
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
  messages: Arr<Msg>;
  markLocalNostrMessageDeleted: (m: Msg) => Promise<WriteOutcome>;
  resolveContactId: (peerPubkey: string) => string | null;
  updateLocalNostrMessage: T.UpdateLocalNostrMessage;
  writtenOf: (messageId: string) => Promise<WriteOutcome>;
  visibleSinceSec: number | null;
}
type InsertedMsg = {
  contactId: string;
  content: string;
  createdAtSec: number;
  messageId: string;
  peerPubkey: string;
};
const NONE = { inserted: null, written: NO_WRITE };
const LATER = { inserted: null, written: FOR_NOW };
const upd = (written: Promise<WriteOutcome>) => ({ inserted: null, written });
const isInFrom = (m: Msg, cid: string, pk: string) =>
  tr(m.direction) === "in" &&
  (tr(m.contactId) === cid || Conta.normalizePubkeyHex(m.pubkey) === pk);
export const applyChatMessageReceived = (
  ev: LSTR.ChatMessageReceived,
  ctx: ChatInboxContext,
): { inserted: InsertedMsg | null; written: Promise<WriteOutcome> } => {
  if (ctx.isBlockedPubkey(ev.from)) return LATER;
  if (ctx.identitySinceSec !== null && ev.sentAt < ctx.identitySinceSec)
    return NONE;
  if (ctx.visibleSinceSec !== null && ev.sentAt < ctx.visibleSinceSec)
    return LATER;
  const cid =
    ctx.resolveContactId(ev.from) ?? Conta.buildUnknownContactId(ev.from);
  if (!cid) return NONE;
  const content = bodyText(ev.body);
  const scoped = ctx.messages.filter((m) => isInFrom(m, cid, ev.from));
  if (ev.editOf !== null) {
    const eo = ev.editOf;
    const tgt = scoped.find(
      (m) => tr(m.rumorId) === eo || tr(m.editedFromId) === eo,
    );
    if (
      BL.parseCashuPaymentRequestMessage(content) ||
      (tgt &&
        BL.parseCashuPaymentRequestMessage(tgt.originalContent || tgt.content))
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
      if (isDeletedMessage(tgt)) return NONE;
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
    if (ed && BL.parseCashuPaymentRequestMessage(content))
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
      return !tr(ed.originalContent) && !isDeletedMessage(ed) && id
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
) => {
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
) => {
  const byPeer = ev._tag === "ChatMessageDeleted";
  const peer = byPeer ? ev.from : ev.to;
  if (byPeer && ctx.isBlockedPubkey(peer)) return FOR_NOW;
  if (ctx.identitySinceSec !== null && ev.sentAt < ctx.identitySinceSec)
    return NO_WRITE;
  const cid = ctx.resolveContactId(peer) ?? Conta.buildUnknownContactId(peer);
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
      content: DELETED_MESSAGE_CONTENT,
      wrapId: ev.deleteOf,
      rumorId: ev.deleteOf,
      pubkey: ev.from,
      createdAtSec: ev.sentAt,
      deletedAtSec: ev.sentAt,
      status: "sent",
    }).written;
  }
  const tgts = matches.filter(
    (m) => !isDeletedMessage(m) && !carriesPayment(m.content),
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
const NPUB_S =
  "(?:nostr:)?npub1[023456789acdefghjklmnpqrstuvwxyz]+(?:@npub\\.cash)?";
const CASHU_S = "cashu[0-9A-Za-z_-]+={0,2}";
const NPUB_RE = new RegExp(NPUB_S, "gi");
const NPUB_EXACT = new RegExp(`^${NPUB_S}$`, "i");
const ENT_RE = new RegExp(
  `${NPUB_S}|${CASHU_S}|(?:https?:\\/\\/|www\\.)[^\\s<>"']+`,
  "gi",
);
const ENTITY_TEST = new RegExp(`${NPUB_S}|${CASHU_S}`, "i");
const fmtInline = (s: string) =>
  s
    .replace(NPUB_RE, (m) => {
      const n = T.normalizeNpubIdentifier(m);
      return n ? T.formatShortNpub(n) : m;
    })
    .replace(
      new RegExp(CASHU_S, "gi"),
      (m) => T.previewTokenText(BL.extractCashuTokenFromText(m)) ?? m,
    );
export const chatMessagePlainText = (c: string) => {
  const s = LSTR.parseSharedListingMessage(c);
  return s ? s.note || s.shared.listing.title : c;
};
export const formatChatMessagePreviewText = (p: {
  content: string;
  deleted?: boolean | undefined;
  direction?: "in" | "out" | null;
  formatDisplayedAmountText: (amountSat: number) => string;
  t: Translate;
}) => {
  const { content: c, t } = p;
  if (p.deleted) return t("chatMessageDeleted");
  const out = p.direction === "out";
  const sh = LSTR.parseSharedListingMessage(c);
  if (sh)
    return sh.note
      ? fmtInline(sh.note)
      : t("chatListingMessage").replace("{title}", sh.shared.listing.title);
  const img = parsePrivateImageMessage(c);
  if (img) return privateImagePreviewText(t, img);
  const ofr = PP.decodeBankPaymentOffer(c);
  if (ofr) {
    if (ofr.status === "offered")
      return t(
        out
          ? "bankPaymentOfferPreviewOutgoing"
          : "bankPaymentOfferPreviewIncoming",
      ).replace("{amount}", ofr.amountText);
    const unm = BL.getUnmatchedBankPaymentOfferStatus(ofr);
    return unm === "canceled"
      ? t("bankPaymentOfferPreviewCanceled")
      : `${t("bankPaymentOfferTitle")}: ${BL.getBankPaymentOfferStatusLabel(unm ?? ofr.status, false, t)}`;
  }
  const req = BL.parseCashuPaymentRequestMessage(c);
  if (req)
    return req.amount === null
      ? t(
          out
            ? "paymentRequestPreviewOutgoingAnyAmount"
            : "paymentRequestPreviewIncomingAnyAmount",
        )
      : t(
          out
            ? "paymentRequestPreviewOutgoing"
            : "paymentRequestPreviewIncoming",
        ).replace("{amount}", p.formatDisplayedAmountText(req.amount));
  return BL.parseLinkyPaymentRequestDeclineMessage(c)
    ? t(
        out
          ? "paymentRequestDeclinedPreviewOutgoing"
          : "paymentRequestDeclinedPreviewIncoming",
      )
    : fmtInline(c);
};
export type BankPaymentOfferPeerNotice =
  | "accepted_by_other"
  | "backup_recipient";
export type InlineEntity =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "link";
      readonly start: number;
      readonly url: string;
      readonly displayText: string;
      readonly trailingText: string;
    }
  | {
      readonly kind: "npub";
      readonly start: number;
      readonly text: string;
      readonly npub: string;
    }
  | { readonly kind: "token"; readonly start: number; readonly text: string };
const BR = [
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
] as const;
const parseLink = (raw: string) => {
  let s = raw.replace(/[.,!?;:]+$/, "");
  for (const [o, c] of BR)
    while (s.endsWith(c) && s.split(c).length > s.split(o).length)
      s = s.slice(0, -1);
  if (!s) return null;
  try {
    const u = new URL(/^www\./i.test(s) ? `https://${s}` : s);
    if (
      (u.protocol !== "http:" && u.protocol !== "https:") ||
      (!u.hostname.includes(".") && u.hostname !== "localhost")
    )
      return null;
    return {
      displayText: s,
      trailingText: raw.slice(s.length),
      url: u.toString(),
    };
  } catch {
    return null;
  }
};
const parseEntities = (text: string): Arr<InlineEntity> => {
  const out: InlineEntity[] = [];
  let cur = 0;
  for (const m of text.matchAll(ENT_RE)) {
    const raw = m[0];
    const start = m.index;
    if (start > cur) out.push({ kind: "text", text: text.slice(cur, start) });
    const link = parseLink(raw);
    const npub = NPUB_EXACT.test(raw) ? T.normalizeNpubIdentifier(raw) : null;
    out.push(
      link
        ? { kind: "link", start, ...link }
        : npub
          ? { kind: "npub", start, text: raw, npub }
          : { kind: "token", start, text: raw },
    );
    cur = start + raw.length;
  }
  if (cur < text.length) out.push({ kind: "text", text: text.slice(cur) });
  return out;
};
const parseMsg = T.boundedMemo((c: string) => {
  const isCashuToken = BL.getCashuTokenMessageInfo(c) !== null;
  const bankPaymentOfferInfo = PP.decodeBankPaymentOffer(c);
  const declineInfo = BL.parseLinkyPaymentRequestDeclineMessage(c);
  const paymentRequestInfo = BL.parseCashuPaymentRequestMessage(c);
  const privateImageInfo = parsePrivateImageMessage(c);
  const sharedListing = LSTR.parseSharedListingMessage(c);
  const isStandaloneCashuToken = BL.isStandaloneCashuTokenMessage(c);
  const inlineEntities = parseEntities(sharedListing?.note ?? c);
  const hide = Boolean(
    paymentRequestInfo ||
    bankPaymentOfferInfo ||
    declineInfo ||
    privateImageInfo ||
    isStandaloneCashuToken,
  );
  return {
    bankPaymentOfferInfo,
    declineInfo,
    isCashuToken,
    isStandaloneCashuToken,
    hasCashuText: isCashuToken || /cashu/i.test(c),
    hasNpubText: /npub1/i.test(c),
    inlineEntities,
    isIdentityChange: Conta.parseIdentityChangeMessageContent(c) !== null,
    linkPreviewUrl: hide
      ? null
      : (inlineEntities.find((e) => e.kind === "link")?.url ?? null),
    paymentRequestInfo,
    privateImageInfo,
    sharedListing,
  };
}, 5_000);
const isPay = (p: ReturnType<typeof parseMsg>) =>
  p.isCashuToken ||
  Boolean(p.paymentRequestInfo || p.bankPaymentOfferInfo || p.declineInfo);
const carriesPayment = (c: string) => isPay(parseMsg(c));
export const canEditChatMessage = (m: Msg) => {
  const p = parseMsg(m.content);
  return (
    m.direction === "out" &&
    Boolean(tr(m.rumorId)) &&
    !isDeletedMessage(m) &&
    !isPay(p) &&
    !p.privateImageInfo &&
    !p.sharedListing
  );
};
const NO_RX: Arr<T.ChatReactionChip> = [];
const rxCache = new WeakMap<
  Arr<Rx>,
  { own: string | null; chips: Arr<T.ChatReactionChip> }
>();
const rxChips = (rx: Arr<Rx> | undefined, ownPk: string | null) => {
  if (!rx) return NO_RX;
  const hit = rxCache.get(rx);
  if (hit?.own === ownPk) return hit.chips;
  const own = tr(ownPk);
  const latest = new Map<string, Rx>();
  for (const r of rx) {
    const pk = tr(r.reactorPubkey);
    const prev = pk ? latest.get(pk) : undefined;
    if (pk && (!prev || r.createdAtSec > prev.createdAtSec)) latest.set(pk, r);
  }
  const counts = new Map<string, { count: number; reactedByMe: boolean }>();
  for (const r of latest.values()) {
    const e = tr(r.emoji);
    const pk = tr(r.reactorPubkey);
    if (!e || !pk) continue;
    const b = counts.get(e) ?? { count: 0, reactedByMe: false };
    b.count += 1;
    if (own && pk === own) b.reactedByMe = true;
    counts.set(e, b);
  }
  const chips = [...counts.entries()]
    .map(([emoji, b]) => ({ emoji, ...b }))
    .sort((a, b) => b.count - a.count || a.emoji.localeCompare(b.emoji));
  rxCache.set(rx, { own: ownPk, chips });
  return chips;
};
export interface ChatMessageViewModelInputs {
  bankPaymentOfferMessages: Msg[];
  cashuBalanceAfterMelt: number;
  cashuIsBusy: boolean;
  chatMessages: Msg[];
  chatOwnPubkeyHex: string | null;
  formatDisplayedAmountText: (amount: number) => string;
  lang: string;
  peerSeenSinceSec: number;
  peerSeenUpToSec: number;
  reactionsByMessageId: ReadonlyMap<string, Rx[]>;
  receivedSatByRequestId: BL.ReceivedSatByRequestId;
  t: Translate;
  tailCount?: number;
}
const FINAL = new Set([
  "accepted_by_other",
  "bank_details_sent",
  "bank_paid",
  "canceled",
  "settled",
]);
const PRIO = new Set(["bank_details_sent", "bank_paid", "settled"]);
const fmts = new Map<string, Intl.DateTimeFormat>();
const fmtTime = (loc: string, sec: number) => {
  let f = fmts.get(loc);
  if (!f)
    fmts.set(
      loc,
      (f = new Intl.DateTimeFormat(loc, {
        hour: "2-digit",
        minute: "2-digit",
      })),
    );
  return f.format(sec * 1000);
};
const dayKey = (s: number) => {
  const d = new Date(s * 1000);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};
const joins = (a: Msg | null, b: Msg | null) =>
  Boolean(
    a &&
    b &&
    a.direction === b.direction &&
    (b.createdAtSec || 0) - (a.createdAtSec || 0) < 300 &&
    dayKey(a.createdAtSec || 0) === dayKey(b.createdAtSec || 0),
  );
const buildFresh = (inp: ChatMessageViewModelInputs) => {
  const loc = T.normalizeLocale(inp.lang);
  const msgs = inp.chatMessages;
  const start =
    inp.tailCount !== undefined && inp.tailCount < msgs.length
      ? Math.max(0, msgs.length - inp.tailCount)
      : 0;
  const byR = new Map<string, Msg>();
  for (const m of msgs) {
    const id = tr(m.rumorId);
    if (id) byR.set(id, m);
  }
  const offers = new Map<
    string,
    { cid: string; info: PP.BankPaymentOfferInfo; at: number }[]
  >();
  for (const m of inp.bankPaymentOfferMessages) {
    const info = parseMsg(m.content).bankPaymentOfferInfo;
    if (!info) continue;
    const list = offers.get(info.offerId) ?? [];
    list.push({
      cid: m.contactId.trim(),
      info,
      at: info.statusUpdatedAtSec || m.createdAtSec || 0,
    });
    offers.set(info.offerId, list);
  }
  const ans = BL.paymentRequestAnswersByRumorId(
    msgs,
    inp.receivedSatByRequestId,
  );
  const noticeOf = (
    m: Msg,
    info: PP.BankPaymentOfferInfo | null,
  ): BankPaymentOfferPeerNotice | null => {
    if (!info || m.direction !== "out" || FINAL.has(info.status)) return null;
    const cid = m.contactId.trim();
    const curAt = info.statusUpdatedAtSec || m.createdAtSec || 0;
    let acc = false;
    let prio = false;
    for (const c of offers.get(info.offerId) ?? []) {
      if (!c.cid || c.cid === cid) continue;
      if (PRIO.has(c.info.status)) {
        acc = prio = true;
        break;
      }
      if (c.info.status !== "accepted") continue;
      acc = true;
      if (
        info.status === "accepted" &&
        (c.at < curAt || (c.at === curAt && c.cid.localeCompare(cid) < 0))
      )
        prio = true;
    }
    return !acc
      ? null
      : info.status === "accepted"
        ? prio
          ? "backup_recipient"
          : null
        : "accepted_by_other";
  };
  return (start > 0 ? msgs.slice(start) : msgs).map((m, off) => {
    const i = start + off;
    const p = parseMsg(m.content);
    const rid = tr(m.rumorId);
    const at = m.createdAtSec || 0;
    const reqSt: BL.PaymentRequestStatus = ans.get(rid) ?? "requested";
    const rTo = tr(m.replyToId);
    const fb = ne(m.replyToContent);
    const rep = rTo ? byR.get(rTo) : null;
    const del = isDeletedMessage(m);
    const replyQuoteText =
      rTo || fb
        ? formatChatMessagePreviewText({
            content: rep?.content ?? fb ?? "",
            deleted: Boolean(rep && isDeletedMessage(rep)),
            direction: rep?.direction ?? null,
            formatDisplayedAmountText: inp.formatDisplayedAmountText,
            t: inp.t,
          })
        : null;
    const pk = tr(p.bankPaymentOfferInfo?.offererPublicKey);
    const prev = i > 0 ? msgs[i - 1]! : null;
    const next = i + 1 < msgs.length ? msgs[i + 1]! : null;
    const newDay = !prev || dayKey(prev.createdAtSec || 0) !== dayKey(at);
    const jp = !newDay && joins(prev, m);
    const jn = joins(m, next);
    const showTime =
      !p.isIdentityChange &&
      (!jn ||
        Math.floor((next?.createdAtSec || 0) / 60) !== Math.floor(at / 60));
    const pend = m.direction === "out" && (m.status ?? "sent") === "pending";
    const timeText = showTime
      ? `${fmtTime(loc, at)}${m.isEdited ? ` · ${inp.t("chatEdited")}` : ""}${pend ? ` · ${inp.t("chatPendingShort")}` : ""}`
      : "";
    const groupPosition: "single" | "first" | "middle" | "last" = jp
      ? jn
        ? "middle"
        : "last"
      : jn
        ? "first"
        : "single";
    return {
      ...p,
      bankPaymentOfferPeerNotice: noticeOf(m, p.bankPaymentOfferInfo),
      canActOnPaymentRequest:
        Boolean(p.paymentRequestInfo) &&
        m.direction === "in" &&
        !m.isEdited &&
        reqSt === "requested",
      canDelete: Boolean(rid) && !del && !isPay(p),
      canEdit: canEditChatMessage(m),
      canReplyOrReact: Boolean(rid) && !del,
      canSettleBankPaymentOffer:
        p.bankPaymentOfferInfo?.status === "bank_paid" &&
        ((Boolean(pk) && pk === inp.chatOwnPubkeyHex) || m.direction === "out"),
      daySeparatorLabel: newDay
        ? T.formatChatDayLabel(at * 1000, inp.lang, inp.t)
        : null,
      groupPosition,
      isSeen:
        m.direction === "out" &&
        at > inp.peerSeenSinceSec &&
        at <= inp.peerSeenUpToSec,
      linkPreviewUrl: del ? null : p.linkPreviewUrl,
      message: m,
      payPaymentRequestDisabled:
        !p.paymentRequestInfo ||
        inp.cashuIsBusy ||
        (p.paymentRequestInfo.amount ?? 1) > inp.cashuBalanceAfterMelt,
      paymentRequestStatus: p.paymentRequestInfo ? reqSt : null,
      reactions: rid
        ? rxChips(inp.reactionsByMessageId.get(rid), inp.chatOwnPubkeyHex)
        : NO_RX,
      replyQuoteText,
      showTime,
      timeText,
    };
  });
};
export type ChatMessageViewModel = ReturnType<typeof buildFresh>[number];
const sameVm = (a: ChatMessageViewModel, b: ChatMessageViewModel) =>
  T.shallowEqual(a, b) ||
  (T.shallowEqual(a.message, b.message) &&
    T.shallowEqual({ ...a, message: b.message }, b));
export const buildChatMessageViewModels = (
  inputs: ChatMessageViewModelInputs,
  prev?: Arr<ChatMessageViewModel>,
): Arr<ChatMessageViewModel> => {
  const next = buildFresh(inputs);
  if (!prev?.length) return next;
  const byId = new Map(prev.map((vm) => [vm.message.id, vm]));
  const shared = next.map((vm) => {
    const b = byId.get(vm.message.id);
    return b && sameVm(b, vm) ? b : vm;
  });
  return T.sameItems(prev, shared) ? prev : shared;
};
export const createChatMessageViewModelsBuilder = () => {
  let prev: Arr<ChatMessageViewModel> | undefined;
  return (inputs: ChatMessageViewModelInputs) =>
    (prev = buildChatMessageViewModels(inputs, prev));
};
type ReadMsg = { createdAtSec: number; direction: "in" | "out" };
type Times = {
  newestAnyAtSec: number;
  newestIncomingAtSec: number;
  newestOutgoingAtSec: number;
};
const posN = (v: number | null | undefined) =>
  v && Number.isFinite(v) && v > 0 ? v : 0;
const addT = (t: Times, m: ReadMsg) => {
  const s = posN(m.createdAtSec);
  if (!s) return;
  if (s > t.newestAnyAtSec) t.newestAnyAtSec = s;
  if (m.direction === "in") {
    if (s > t.newestIncomingAtSec) t.newestIncomingAtSec = s;
  } else if (s > t.newestOutgoingAtSec) t.newestOutgoingAtSec = s;
};
const zero = (): Times => ({
  newestAnyAtSec: 0,
  newestIncomingAtSec: 0,
  newestOutgoingAtSec: 0,
});
export const summarizeConversationReadTimes = (msgs: Arr<ReadMsg>) => {
  const t = zero();
  for (const m of msgs) addT(t, m);
  return t;
};
const isUnread = (t: Times, lastSeen: number | null) => {
  if (!t.newestIncomingAtSec) return false;
  const c = posN(lastSeen);
  return c > 0
    ? t.newestIncomingAtSec > c
    : !t.newestOutgoingAtSec || t.newestIncomingAtSec > t.newestOutgoingAtSec;
};
export const resolveChatLastSeenAdvance = (
  t: Times,
  lastSeen: number | null,
) =>
  isUnread(t, lastSeen) && t.newestAnyAtSec > posN(lastSeen)
    ? t.newestAnyAtSec
    : null;
export const collectUnreadNewestIncomingByContactId = (
  msgs: Arr<ReadMsg & { contactId: string }>,
  lastSeen: ReadonlyMap<string, number>,
  visSince: number | null,
) => {
  const byC = new Map<string, Times>();
  for (const m of msgs) {
    const cid = m.contactId.trim();
    if (!cid || m.createdAtSec <= (visSince ?? 0)) continue;
    let t = byC.get(cid);
    if (!t) byC.set(cid, (t = zero()));
    addT(t, m);
  }
  const out = new Map<string, number>();
  for (const [cid, t] of byC)
    if (isUnread(t, lastSeen.get(cid) ?? null))
      out.set(cid, t.newestIncomingAtSec);
  return out;
};
export const contactsToRestore = <
  C extends { id: string; archivedAtSec: number | null },
>(
  cs: Arr<C>,
  unread: ReadonlyMap<string, number>,
) =>
  cs.filter((c) => {
    const arch = posN(c.archivedAtSec);
    return arch > 0 && (unread.get(c.id.trim()) ?? 0) > arch;
  });
export type ContactWithChatState = LS.ContactRecord & {
  chatLastSeenAtSec: number | null;
  chatPeerSeenSinceSec: number | null;
  chatPeerSeenAtSec: number | null;
};
export const joinContactChatState = (
  cs: Arr<LS.ContactRecord>,
  convs: Arr<LS.ConversationRecord>,
): ContactWithChatState[] => {
  const byId = new Map(convs.map((c) => [c.id, c]));
  return cs.map((c) => {
    const cv = byId.get(LS.directConversationIdFor(c.id));
    return {
      ...c,
      chatLastSeenAtSec: cv?.lastSeenAtSec ?? null,
      chatPeerSeenSinceSec: cv?.peerSeenSinceSec ?? null,
      chatPeerSeenAtSec: cv?.peerSeenAtSec ?? null,
    };
  });
};
const loadKw: Record<T.Lang, () => Promise<Arr<string>>> = {
  cs: () => import("./emojiKeywords/cs").then((m) => m.default.split("\n")),
  de: () => import("./emojiKeywords/de").then((m) => m.default.split("\n")),
  en: () => import("./emojiKeywords/en").then((m) => m.default.split("\n")),
  pt: () => import("./emojiKeywords/pt").then((m) => m.default.split("\n")),
  sk: () => import("./emojiKeywords/sk").then((m) => m.default.split("\n")),
};
export type EmojiSearchIndex = Arr<{
  readonly emoji: string;
  readonly terms: Arr<string>;
}>;
const normE = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase().trim();
const eCache = new Map<T.Lang, Promise<EmojiSearchIndex>>();
export const loadEmojiSearchIndex = (
  lang: T.Lang,
): Promise<EmojiSearchIndex> => {
  const hit = eCache.get(lang);
  if (hit) return hit;
  const ls: T.Lang[] = lang === "en" ? ["en"] : [lang, "en"];
  const p = Promise.all(ls.map((c) => loadKw[c]()))
    .then((sets) =>
      REACTION_EMOJIS.map((emoji, i) => ({
        emoji,
        terms: [
          ...new Set(sets.flatMap((r) => (r[i] ?? "").split("|").map(normE))),
        ].filter(Boolean),
      })),
    )
    .catch((e: unknown) => {
      eCache.delete(lang);
      throw e;
    });
  eCache.set(lang, p);
  return p;
};
const rankE = (t: string, q: string) =>
  t.startsWith(q)
    ? 0
    : t.split(/[\s:_-]+/u).some((w) => w.startsWith(q))
      ? 1
      : t.includes(q)
        ? 2
        : Infinity;
export const searchEmojis = (
  idx: EmojiSearchIndex,
  query: string,
  limit = Infinity,
) => {
  const q = normE(query);
  if (!q) return [];
  return idx
    .map((e, i) => ({
      e: e.emoji,
      i,
      r: Math.min(...e.terms.map((t) => rankE(t, q))),
    }))
    .filter((m) => Number.isFinite(m.r))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .slice(0, limit)
    .map((m) => m.e);
};
// Two chars keep `:)`/`:D` out; leading space keeps out times like `12:30`.
const SC = /(?:^|\s):([\p{L}\p{N}_+-]{2,})$/u;
export const getEmojiShortcodeQuery = (v: string, caret: number) => {
  const end = Math.max(0, Math.min(caret, v.length));
  const query = v.slice(0, end).match(SC)?.[1];
  return query === undefined
    ? null
    : { end, query, start: end - query.length - 1 };
};
export const applyEmojiShortcode = (
  v: string,
  sc: { readonly start: number; readonly end: number },
  emoji: string,
) => ({
  caret: sc.start + emoji.length + 1,
  value: `${v.slice(0, sc.start)}${emoji} ${v.slice(sc.end)}`,
});
export type InboxContactRowLike = T.ContactNameRowLike & {
  npub?: OptStr;
  nameSetByUser?: boolean | number | null | undefined;
};
export interface InboxContact {
  id: string;
  name: string | null;
  npub: string | null;
}
export const buildContactIndex = (cs: Arr<InboxContactRowLike>) => {
  const byPk = new Map<string, InboxContact>();
  const fmt = T.createContactNameFormatter(cs);
  const sorted = [...cs].sort(
    (a, b) =>
      Number(T.isDeletedContact(a)) - Number(T.isDeletedContact(b)) ||
      tr(a.id).localeCompare(tr(b.id)),
  );
  for (const c of sorted) {
    const npub = T.normalizeNpubIdentifier(c.npub ?? "");
    const pk = npub ? LSTR.decodeNpub(npub) : null;
    const id = tr(c.id);
    if (npub && pk && id && !byPk.has(pk))
      byPk.set(pk, { id, name: fmt(c) || null, npub });
  }
  return byPk;
};
export interface InboxNotificationsContext {
  findContact: (pubkey: string) => InboxContact | null;
  formatDisplayedAmountText: (amountSat: number) => string;
  maybeShowPwaNotification: (
    title: string,
    body: string,
    tag?: string,
  ) => Promise<void>;
  messages: Arr<Msg>;
  onOpenInboxMessageToast: (p: {
    contactId: string;
    messageId?: string;
  }) => void;
  pushToast: (message: string, options?: PushToastOptions) => void;
  route: T.RouteWithOptionalId;
  t: Translate;
  isAppVisible?: (() => boolean) | undefined;
}
type Ctx = InboxNotificationsContext;
const openChat = (r: T.RouteWithOptionalId, id: string) =>
  r.kind === "chat" && Boolean(id) && (r.id ?? "") === id;
const openOffer = (r: T.RouteWithOptionalId, id: string) =>
  r.kind === "bankPaymentOffer" && Boolean(id) && (r.offerId ?? "") === id;
const sender = (ctx: Ctx, pk: string) => {
  const c = ctx.findContact(pk);
  const p = LSTR.parsePubkey(pk);
  return (
    c?.name ??
    T.formatShortNpub(c?.npub ?? (p ? LSTR.encodeNpub(p) : pk)) ??
    ctx.t("unknownContactTitle")
  );
};
const titleOf = (ctx: Ctx, pk: string) => {
  const c = ctx.findContact(pk);
  return c?.name ?? (c ? ctx.t("appTitle") : ctx.t("unknownContactTitle"));
};
const toastTxt = (ctx: Ctx, name: string, msg: string) =>
  ctx
    .t("chatIncomingMessageToast")
    .replace("{name}", name)
    .replace("{message}", msg);
export const showVisibleToast = (
  ctx: Pick<Ctx, "pushToast" | "isAppVisible">,
  msg: string,
  opts?: PushToastOptions,
) => {
  try {
    if (ctx.isAppVisible ? ctx.isAppVisible() : T.documentIsVisible()) {
      if (opts) ctx.pushToast(msg, opts);
      else ctx.pushToast(msg);
    }
  } catch {
    /* non-browser */
  }
};
export const notifyInsertedChatMessage = (ins: InsertedMsg, ctx: Ctx) => {
  if (
    BL.extractCashuTokenFromText(ins.content) !== null ||
    openChat(ctx.route, ins.contactId)
  )
    return;
  const fmt = formatChatMessagePreviewText({
    content: ins.content,
    direction: "in",
    formatDisplayedAmountText: ctx.formatDisplayedAmountText,
    t: ctx.t,
  });
  const prev = fmt.length > 80 ? `${fmt.slice(0, 80)}…` : fmt;
  showVisibleToast(ctx, toastTxt(ctx, sender(ctx, ins.peerPubkey), prev), {
    onClick: () =>
      ctx.onOpenInboxMessageToast({
        contactId: ins.contactId,
        ...(ins.messageId ? { messageId: ins.messageId } : {}),
      }),
  });
  void ctx.maybeShowPwaNotification(
    titleOf(ctx, ins.peerPubkey),
    fmt,
    `msg_${ins.peerPubkey}`,
  );
};
export const handlePaymentNoticeReceived = (
  ev: LSTR.PaymentNoticeReceived,
  cid: string,
  delivery: "backfill" | "live",
  ctx: Ctx,
) => {
  const dup = ctx.messages.some(
    (m) =>
      tr(m.contactId) === cid &&
      tr(m.direction) === "in" &&
      Number.isFinite(m.createdAtSec) &&
      Math.abs(m.createdAtSec - ev.sentAt) <= 120 &&
      BL.extractCashuTokenFromText(m.content) !== null,
  );
  if (delivery !== "live" || dup) return;
  const txt = ctx.t(
    ev.context === "bank_payment_offer"
      ? "notificationReceivedBankPaymentReimbursement"
      : "notificationReceivedMoney",
  );
  if (!openChat(ctx.route, cid) && !openOffer(ctx.route, ev.offerId ?? ""))
    showVisibleToast(ctx, toastTxt(ctx, sender(ctx, ev.from), txt));
  void ctx.maybeShowPwaNotification(titleOf(ctx, ev.from), txt, ev.noticeId);
};
export const notifyBankOfferSnapshot = (
  offer: PP.BankPaymentOffer,
  sc: {
    contactId: string;
    delivery: "backfill" | "live";
    isOutgoing: boolean;
    isSelfAuthored: boolean;
    peerPubkey: string;
  },
  ctx: Ctx,
) => {
  if (sc.delivery !== "live" || sc.isSelfAuthored) return;
  const idle =
    !openChat(ctx.route, sc.contactId) && !openOffer(ctx.route, offer.offerId);
  if (PP.isTerminalBankPaymentOfferStatus(offer.status)) {
    const key =
      idle && offer.status === "accepted_by_other" && !sc.isOutgoing
        ? "bankPaymentOfferAcceptedByOther"
        : idle && offer.status === "declined" && sc.isOutgoing
          ? "bankPaymentOfferDeclinedNotification"
          : null;
    if (!key) return;
    const lbl = sender(ctx, sc.peerPubkey);
    const txt = ctx.t(key);
    showVisibleToast(ctx, toastTxt(ctx, lbl, txt), {
      onClick: () => ctx.onOpenInboxMessageToast({ contactId: sc.contactId }),
    });
    void ctx.maybeShowPwaNotification(lbl, txt, offer.snapshotId);
    return;
  }
  if (idle)
    showVisibleToast(
      ctx,
      toastTxt(ctx, sender(ctx, sc.peerPubkey), offer.text),
    );
  void ctx.maybeShowPwaNotification(
    titleOf(ctx, sc.peerPubkey),
    offer.text,
    offer.snapshotId,
  );
};
export const hasMessageEntityPreview = (c: string) => ENTITY_TEST.test(c);
type Scope = Pick<Msg, "contactId" | "direction">;
const ckey = (m: Scope, id: OptStr) => {
  const v = tr(id);
  const c = tr(m.contactId);
  const d = tr(m.direction);
  return v && c && (d === "in" || d === "out") ? `${c}|${d}|${v}` : "";
};
export const getLocalNostrMessageRumorKey = (m: Scope & Pick<Msg, "rumorId">) =>
  ckey(m, m.rumorId);
export const getLocalNostrMessageClientKey = (
  m: Scope & Pick<Msg, "clientId">,
) => ckey(m, m.clientId);
const score = (m: Msg) =>
  (tr(m.wrapId) ? 4 : 0) +
  (tr(m.clientId) ? 2 : 0) +
  (getLocalNostrMessageRumorKey(m) ? 1 : 0) +
  ((m.status ?? "sent") === "sent" ? 1 : 0);
const pref = (a: OptStr, b: OptStr) =>
  tr(a) || tr(b) || (a === null || b === null ? null : undefined);
const mergeMeta = (p: Msg, a: Msg): Msg => {
  const cid = pref(p.clientId, a.clientId);
  const rTo = pref(p.replyToId, a.replyToId);
  const rTxt = pref(p.replyToContent, a.replyToContent);
  const root = pref(p.rootMessageId, a.rootMessageId);
  const edFrom = pref(p.editedFromId, a.editedFromId);
  const orig = pref(p.originalContent, a.originalContent);
  const isEd = p.isEdited || a.isEdited ? true : (p.isEdited ?? a.isEdited);
  const loc = p.localOnly || a.localOnly ? true : (p.localOnly ?? a.localOnly);
  return {
    ...p,
    rumorId: pref(p.rumorId, a.rumorId) ?? null,
    pubkey: pref(p.pubkey, a.pubkey) ?? p.pubkey,
    editedAtSec: p.editedAtSec ?? a.editedAtSec ?? null,
    ...(cid ? { clientId: cid } : {}),
    ...(isEd !== undefined ? { isEdited: isEd } : {}),
    ...(loc !== undefined ? { localOnly: loc } : {}),
    ...(rTo ? { replyToId: rTo } : {}),
    ...(rTxt ? { replyToContent: rTxt } : {}),
    ...(root ? { rootMessageId: root } : {}),
    ...(edFrom ? { editedFromId: edFrom } : {}),
    ...(orig ? { originalContent: orig } : {}),
  };
};
const asDel = (m: Msg, deletedAtSec: number): Msg => ({
  ...m,
  content: DELETED_MESSAGE_CONTENT,
  deletedAtSec,
  originalContent: null,
  replyToContent: null,
});
export const compareMessagesByTime = (a: Msg, b: Msg) =>
  a.createdAtSec - b.createdAtSec ||
  (a.createdAt ?? "").localeCompare(b.createdAt ?? "");
const crKey = (m: Msg) => {
  const c = tr(m.contactId);
  const r = tr(m.rumorId);
  return c && r ? `${c}|${r}` : "";
};
const applyDeletions = (msgs: Msg[]) => {
  const delAt = new Map<string, number>();
  for (const m of msgs) {
    const k = crKey(m);
    if (k && isDeletedMessage(m)) delAt.set(k, m.deletedAtSec ?? 0);
  }
  if (!delAt.size) return msgs;
  const prot = new Set(
    msgs
      .filter(
        (m) =>
          delAt.has(crKey(m)) &&
          !isDeletedMessage(m) &&
          carriesPayment(m.content),
      )
      .map(crKey),
  );
  const shown = new Set<string>();
  return msgs.flatMap((m) => {
    const k = crKey(m);
    const at = delAt.get(k);
    if (at === undefined) return [m];
    if (prot.has(k)) return isDeletedMessage(m) ? [] : [m];
    if (shown.has(k)) return [];
    shown.add(k);
    return [isDeletedMessage(m) ? m : asDel(m, at)];
  });
};
export const dedupeNostrMessagesByPriority = (input: Arr<Msg>) => {
  const out: Msg[] = [];
  const byW = new Map<string, number>();
  const byC = new Map<string, number>();
  const byR = new Map<string, number>();
  let mergedAny = false;
  for (const m of [...input].sort(compareMessagesByTime)) {
    const w = tr(m.wrapId);
    const ck = getLocalNostrMessageClientKey(m);
    const rk = getLocalNostrMessageRumorKey(m);
    const wi = w ? byW.get(w) : undefined;
    const ci = wi === undefined && ck ? byC.get(ck) : undefined;
    const ri =
      wi === undefined && ci === undefined && rk ? byR.get(rk) : undefined;
    const idx = wi ?? ci ?? ri;
    if (idx === undefined) {
      const i = out.push(m) - 1;
      if (w) byW.set(w, i);
      if (ck) byC.set(ck, i);
      if (rk) byR.set(rk, i);
      continue;
    }
    mergedAny = true;
    const cur = out[idx];
    const cw = tr(cur.wrapId);
    const cc = tr(cur.clientId);
    const mc = tr(m.clientId);
    const keepCur =
      (ci !== undefined && cw && w && cw !== w) ||
      (ri !== undefined && ((cw && w && cw !== w) || (cc && mc && cc !== mc)));
    const next = keepCur
      ? cur
      : score(m) !== score(cur)
        ? score(m) > score(cur)
          ? m
          : cur
        : m.createdAtSec >= cur.createdAtSec
          ? m
          : cur;
    const alt = next === cur ? m : cur;
    const merged = mergeMeta(next, alt);
    const del = isDeletedMessage(cur) ? cur : isDeletedMessage(m) ? m : null;
    const other = del === cur ? m : cur;
    out[idx] = del
      ? !isDeletedMessage(other) && carriesPayment(other.content)
        ? mergeMeta(other, del)
        : asDel(merged, del.deletedAtSec ?? 0)
      : merged;
    for (const [map, k] of [
      [byW, tr(next.wrapId)],
      [byC, getLocalNostrMessageClientKey(next)],
      [byR, getLocalNostrMessageRumorKey(next)],
      [byR, getLocalNostrMessageRumorKey(alt)],
    ] as const)
      if (k) map.set(k, idx);
  }
  if (mergedAny) out.sort(compareMessagesByTime);
  return applyDeletions(out);
};
const editKey = (m: Msg) => ckey(m, tr(m.editedFromId) || tr(m.rumorId));
export const dedupeChatMessages = (list: Msg[]) => {
  const seenF = new Set<string>();
  const deduped = dedupeNostrMessagesByPriority(list).filter((m) => {
    if (tr(m.wrapId) || getLocalNostrMessageClientKey(m)) return true;
    const c = tr(m.content);
    if (!c || (m.createdAtSec || 0) <= 0) return true;
    const fk = `${tr(m.direction)}|${m.createdAtSec}|${c}`;
    if (seenF.has(fk)) return false;
    seenF.add(fk);
    return true;
  });
  const vis = new Map<string, Msg>();
  for (const m of deduped) {
    const k = editKey(m);
    if (!k) continue;
    const cur = vis.get(k);
    const edDiff = cur
      ? Number(Boolean(tr(m.editedFromId) || m.isEdited)) -
        Number(Boolean(tr(cur.editedFromId) || cur.isEdited))
      : 1;
    const atDiff = cur ? (m.editedAtSec ?? 0) - (cur.editedAtSec ?? 0) : 0;
    if (
      !cur ||
      edDiff > 0 ||
      (edDiff === 0 &&
        (atDiff > 0 || (atDiff === 0 && m.createdAtSec >= cur.createdAtSec)))
    )
      vis.set(k, m);
  }
  return deduped.filter((m) => {
    const k = editKey(m);
    return !k || vis.get(k)?.id === m.id;
  });
};
type MentionContact = {
  groupName: string | null;
  groupNames?: Arr<string>;
  name: string;
  npub: string;
  statusNames: string[];
};
export interface MessageMentionListing {
  readonly authorName: string | null;
  readonly shared: LSTR.SharedListing;
}
type Query = { end: number; query: string; start: number };
export type MessageMentionSuggestion =
  | { kind: "contact"; contact: MentionContact }
  | { kind: "group"; groupName: string; contacts: MentionContact[] };
const lo = (v: string) => v.trim().toLocaleLowerCase();
export const getMessageMentionQuery = (
  v: string,
  caret: number,
): Query | null => {
  const end = Math.max(0, Math.min(caret, v.length));
  const m = v.slice(0, end).match(/(?:^|\s)@([^\s@]*)$/u);
  if (!m) return null;
  const query = m[1] ?? "";
  return { end, query, start: end - query.length - 1 };
};
export const getMessageMentionSuggestions = (
  cs: Arr<MentionContact>,
  query: string,
  excl?: OptStr,
): MessageMentionSuggestion[] => {
  const q = lo(query);
  const ok = (v: string) => !q || lo(v).includes(q);
  const groups = new Map<string, MentionContact[]>();
  for (const c of cs) {
    if (!c.npub || c.npub === excl) continue;
    for (const raw of [...(c.groupNames ?? [c.groupName]), ...c.statusNames]) {
      const g = (raw ?? "").trim();
      if (!g || !ok(g)) continue;
      const list = groups.get(g) ?? [];
      if (!list.some((x) => x.npub === c.npub)) list.push(c);
      groups.set(g, list);
    }
  }
  return [
    ...[...groups.entries()]
      .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
      .map(
        ([groupName, contacts]): MessageMentionSuggestion => ({
          kind: "group",
          groupName,
          contacts,
        }),
      ),
    ...cs
      .filter((c) => c.name && c.npub && ok(c.name))
      .map(
        (contact): MessageMentionSuggestion => ({ kind: "contact", contact }),
      ),
  ].slice(0, 8);
};
export const getListingMentionSuggestions = (
  ls: Arr<MessageMentionListing>,
  q: string,
) => ls.filter((l) => lo(l.shared.listing.title).includes(lo(q))).slice(0, 3);
export const removeMessageMentionQuery = (v: string, m: Query) => ({
  caret: m.start,
  value: `${v.slice(0, m.start)}${v.slice(m.end)}`,
});
export const applyMessageMentionSuggestion = (
  v: string,
  m: Query,
  s: MessageMentionSuggestion,
) => {
  const rep = `${[...new Set(s.kind === "contact" ? [s.contact.npub] : s.contacts.map((c) => c.npub))].join(" ")} `;
  return {
    caret: m.start + rep.length,
    value: `${v.slice(0, m.start)}${rep}${v.slice(m.end)}`,
  };
};
type Mut<X> = { -readonly [K in keyof X]: X[K] };
type NewM = T.NewLocalNostrMessage;
type Src = Partial<Record<keyof Msg, unknown>> & { createdAt?: string };
const txt = (v: unknown) => (typeof v === "string" ? v : "");
const dir = (v: unknown): "in" | "out" | null =>
  tr(v) === "in" ? "in" : tr(v) === "out" ? "out" : null;
const stat = (v: unknown): "pending" | "sent" =>
  tr(v) === "pending" ? "pending" : "sent";
const posFb = (v: unknown, fb: number) => {
  const n = Math.trunc(Number(v ?? 0));
  return Number.isFinite(n) && n > 0 ? n : fb;
};
const vpos = (v: number) => (Number.isSafeInteger(v) && v > 0 ? v : undefined);
const lim = (v: OptStr, max?: number) =>
  typeof v === "string" &&
  v.length > 0 &&
  (max === undefined || v.length <= max)
    ? v
    : undefined;
const opt = (v: OptStr, max?: number) =>
  ne(v) === null ? undefined : lim(v, max);
const pat = (v: OptStr, max?: number) =>
  v === undefined ? undefined : v === null ? null : lim(v, max);
const nowCeil = () => Math.ceil(Date.now() / 1000);
const isSqlTrue = (v: unknown) =>
  v === true || v === 1 || v === "1" || tr(v).toLowerCase() === "true";
export const contactIdByConversationId = (
  convs: Arr<LS.ConversationRecord>,
  cs: Arr<{ readonly id: LS.ContactId }>,
): ReadonlyMap<string, string> => {
  const m = new Map<string, string>();
  for (const c of cs) m.set(LS.directConversationIdFor(c.id), c.id);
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
  const n = nowCeil();
  const fl = (v: unknown) => (db ? isSqlTrue(v) : Boolean(v));
  const ts = (v: unknown) =>
    db ? (v === null ? null : posFb(v, n)) : v ? posFb(v, n) : null;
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
    createdAtSec: posFb(s.createdAtSec, n),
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
) => {
  const d = dir(r.direction);
  const c = txt(r.content);
  const w = tr(r.wrapId);
  return cid && d && c.trim() && w
    ? buildLocal(r, r.id, cid, d, c, w, true)
    : null;
};
export const localMessageFrom = (m: NewM, id: string, w: string) =>
  buildLocal(m, id, tr(m.contactId), m.direction, txt(m.content), w, false);
export const normalizeLegacyLocalMessage = (r: Record<string, unknown>) => {
  const cid = tr(r.contactId);
  const d = dir(r.direction);
  const c = txt(r.content);
  if (!cid || !d || !c.trim()) return null;
  return buildLocal(
    { ...r, deletedAtSec: null },
    tr(r.id) || T.makeLocalId(),
    cid,
    d,
    c,
    tr(r.wrapId) || `legacy:${T.makeLocalId()}`,
    false,
  );
};
export const toLocalNostrReaction = (r: LS.ReactionRecord): Rx | null => {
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
    createdAtSec: posFb(r.createdAtSec, nowCeil()),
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
  dst: Partial<Record<K, OptStr>>,
  src: Partial<Record<K, OptStr>>,
  ks: Arr<K>,
  max?: number,
) => {
  for (const k of ks) {
    const v = opt(src[k], max);
    if (v) dst[k] = v;
  }
};
const cpPat = <K extends string>(
  dst: Partial<Record<K, OptStr>>,
  src: Partial<Record<K, OptStr>>,
  ks: Arr<K>,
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
  const at = vpos(posFb(m.createdAtSec, nowCeil()));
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
  const ed = m.editedAtSec ? vpos(posFb(m.editedAtSec, at)) : undefined;
  const del = m.deletedAtSec ? vpos(posFb(m.deletedAtSec, at)) : undefined;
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
  peer: Pk,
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
  const at = vpos(posFb(r.createdAtSec, nowCeil()));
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
type MsgPatchIn = {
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
};
type RxPatchIn = {
  clientId?: string | null;
  emoji?: string;
  id: string;
  messageId?: string;
  reactorPubkey?: string;
  status?: "pending" | "sent";
  wrapId?: string;
};
export const toMessagePatch = (p: MsgPatchIn): LS.MessagePatch => {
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
export const toReactionPatch = (p: RxPatchIn): LS.ReactionPatch => {
  const o: Mut<LS.ReactionPatch> = {};
  cpPat(o, p, ["clientId"], 1000);
  cpOpt(o, p, ["messageId", "reactorPubkey", "wrapId"], 1000);
  cpOpt(o, p, ["emoji", "status"], 100);
  return o;
};
type MsgFields = Readonly<
  Record<
    Exclude<keyof MsgPatchIn, "id" | "createdAtSec" | "editedAtSec">,
    string | null
  > &
    Record<"createdAtSec" | "deletedAtSec" | "editedAtSec", number | null>
>;
type RxFields = Readonly<Record<Exclude<keyof RxPatchIn, "id">, string | null>>;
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
): MsgPatchIn | null => {
  const p: MsgPatchIn = { id };
  const cw = ne(cur.wrapId) ?? "";
  const cs = stat(cur.status);
  if (u.wrapId !== undefined) {
    const nw = tr(u.wrapId);
    const ns = u.status !== undefined ? stat(u.status) : cs;
    if (nw && nw !== cw && !(cw && !cw.startsWith("pending:") && ns === "sent"))
      p.wrapId = nw;
  }
  if (u.status !== undefined && stat(u.status) !== cs)
    p.status = stat(u.status);
  const del = isDeletedMessage(cur);
  for (const f of MSG_TXT) {
    if (u[f] === undefined || (del && PLAIN.has(f))) continue;
    const nxt = f === "content" ? u[f] : ne(u[f]);
    if (nxt?.trim() && nxt !== (ne(cur[f]) ?? "")) p[f] = nxt;
  }
  for (const f of ["localOnly", "isEdited"] as const)
    if (u[f] && !isSqlTrue(cur[f])) p[f] = "1";
  if (u.createdAtSec !== undefined) {
    const n = posFb(u.createdAtSec, T.nowSeconds());
    if (n !== (cur.createdAtSec ?? 0)) p.createdAtSec = n;
  }
  if (u.editedAtSec) {
    const n = posFb(u.editedAtSec, T.nowSeconds());
    if (n !== cur.editedAtSec) p.editedAtSec = n;
  }
  return Object.keys(p).length > 1 ? p : null;
};
export const buildReactionUpdate = (
  id: string,
  u: Parameters<T.UpdateLocalNostrReaction>[1],
  cur: RxFields,
): RxPatchIn | null => {
  const p: RxPatchIn = { id };
  for (const f of RX_TXT) {
    if (u[f] === undefined) continue;
    const nxt = ne(u[f]);
    if (nxt && nxt !== ne(cur[f])) p[f] = nxt;
  }
  if (u.status !== undefined && stat(u.status) !== stat(cur.status))
    p.status = stat(u.status);
  return Object.keys(p).length > 1 ? p : null;
};
export const NOTIFICATION_OPEN_HASH_PARAM = "notificationOpen";
const unwrap = (v: unknown): unknown => {
  if (typeof v !== "string") return v;
  const n = v.trim();
  if (!n) return null;
  if ((n[0] === "{" && n.endsWith("}")) || (n[0] === "[" && n.endsWith("]"))) {
    try {
      return JSON.parse(n);
    } catch {
      return n;
    }
  }
  return n;
};
export const readNotificationOpenRoute = (v: unknown) => {
  const s = unwrap(v);
  if (typeof s === "string") return s.trim() || null;
  const notif = unwrap(T.readField(s, "notification"));
  const data = unwrap(T.readField(notif, "data") ?? T.readField(s, "data"));
  return (
    String(
      T.readField(s, "route") ?? T.readField(data, "route") ?? "",
    ).trim() || null
  );
};
export const readNotificationOpenTarget = (v: unknown) => {
  const s = unwrap(v);
  if (typeof s !== "object" || s === null) return null;
  const outerEventId = String(T.readField(s, "outerEventId") ?? "").trim();
  const recipientPubkey = Conta.normalizePubkeyHex(
    ne(T.readField(s, "recipientPubkey")),
  );
  if (!outerEventId || !recipientPubkey) return null;
  return {
    outerEventId,
    recipientPubkey,
    senderPubkey: Conta.normalizePubkeyHex(ne(T.readField(s, "senderPubkey"))),
  };
};
export const inboxPeerPubkey = (e: LSTR.WrapInboxEvent) =>
  e._tag === "OwnReactionConfirmed" ||
  e._tag === "OwnRetractionConfirmed" ||
  e._tag === "WrapDropped"
    ? null
    : "from" in e
      ? e.from
      : e.to;
type ObsMsg = {
  readonly id: string;
  readonly createdAtSec: number;
  readonly direction: "in" | "out";
  readonly deletedAtSec?: number | null | undefined;
};
export interface PeerSeenWindow {
  sinceSec: number;
  seenUpToSec: number;
}
const liveIn = (m: ObsMsg) => m.direction === "in" && !m.deletedAtSec;
const mergeSeenWin = (
  ws: Arr<PeerSeenWindow>,
  win: PeerSeenWindow,
): Arr<PeerSeenWindow> => {
  const out: PeerSeenWindow[] = [];
  for (const w of [...ws, win].sort((a, b) => a.sinceSec - b.sinceSec)) {
    const prev = out.at(-1);
    if (prev && w.sinceSec <= prev.seenUpToSec)
      out[out.length - 1] = {
        sinceSec: prev.sinceSec,
        seenUpToSec: Math.max(prev.seenUpToSec, w.seenUpToSec),
      };
    else out.push(w);
  }
  return out.slice(-8);
};
const firstUnobs = (
  msgs: Arr<ObsMsg>,
  obs: ReadonlySet<string>,
  after: number,
  skip: (s: number) => boolean = () => false,
) => {
  let first = Infinity;
  for (const m of msgs) {
    const s = m.createdAtSec || 0;
    if (liveIn(m) && s > after && !obs.has(m.id) && !skip(s))
      first = Math.min(first, s);
  }
  return first;
};
const seenUpTo = (
  msgs: Arr<ObsMsg>,
  obs: ReadonlySet<string>,
  since: number,
  confirmed: Arr<PeerSeenWindow>,
) => {
  const hold = firstUnobs(msgs, obs, since, (s) =>
    confirmed.some((w) => s > w.sinceSec && s <= w.seenUpToSec),
  );
  const floor = Math.max(since, ...confirmed.map((w) => w.seenUpToSec));
  let upTo: number | null = null;
  for (const m of msgs) {
    const s = m.createdAtSec || 0;
    if (liveIn(m) && s > floor && s < hold) upTo = Math.max(upTo ?? 0, s);
  }
  return upTo;
};
export const readCursorUpTo = (
  msgs: Arr<ObsMsg>,
  obs: ReadonlySet<string>,
  lastSeen: number,
) => {
  const at =
    lastSeen > 0
      ? lastSeen
      : summarizeConversationReadTimes(msgs).newestOutgoingAtSec;
  const hold = firstUnobs(msgs, obs, at);
  return resolveChatLastSeenAdvance(
    summarizeConversationReadTimes(
      msgs.filter((m) => (m.createdAtSec || 0) < hold),
    ),
    lastSeen > 0 ? lastSeen : null,
  );
};
const parseRef = (ref: LSTR.OutboxRef) => {
  for (const kind of ["deletion", "message", "reaction"] as const)
    if (ref.startsWith(`${kind}:`)) {
      const id = ref.slice(kind.length + 1).trim();
      return id ? { id, kind } : null;
    }
  return null;
};
const failListeners = new Set<(id: string) => void>();
export const onMessageJobFailed = (fn: (id: string) => void): (() => void) => {
  failListeners.add(fn);
  return () => {
    failListeners.delete(fn);
  };
};
export const applyOutboxResult = (
  res: LSTR.OutboxResult,
  deps: {
    readonly updateLocalNostrMessage: T.UpdateLocalNostrMessage;
    readonly updateLocalNostrReaction: T.UpdateLocalNostrReaction;
    readonly logJobFailed?:
      | ((f: {
          readonly detail: string;
          readonly reason: string;
          readonly ref: LSTR.OutboxRef;
        }) => void)
      | undefined;
  },
) => {
  diag("send.outboxResult", {
    ref: res.ref,
    result: res._tag,
    receipt: res._tag === "OutboxJobSucceeded" ? res.receipt._tag : null,
    reason: res._tag === "OutboxJobFailed" ? res.reason : null,
  });
  const p = parseRef(res.ref);
  if (!p) return;
  if (res._tag === "OutboxJobFailed") {
    deps.logJobFailed?.({
      detail: res.detail,
      reason: res.reason,
      ref: res.ref,
    });
    if (p.kind === "message") for (const l of failListeners) l(p.id);
    return;
  }
  const r = res.receipt;
  if (
    (r._tag === "ChatMessageReceipt" || r._tag === "MessageEditReceipt") &&
    p.kind === "message"
  )
    deps.updateLocalNostrMessage(p.id, {
      rumorId: r._tag === "MessageEditReceipt" ? r.editOf : r.rumorId,
      status: "sent",
    });
  else if (r._tag === "ReactionReceipt" && p.kind === "reaction")
    deps.updateLocalNostrReaction(p.id, { status: "sent", wrapId: r.rumorId });
};
const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};
export const sanitizeExportFileName = (fileName: string, ext: string) => {
  const base = fileName
    .split(/[\\/]/)
    .pop()
    ?.replace(/[<>:"|?*]/g, "")
    .replace(/\p{Cc}/gu, "")
    .trim()
    .replace(/^\.+/, "");
  if (!base) return null;
  const sfx = `.${ext}`;
  const stem = (
    base.toLowerCase().endsWith(sfx)
      ? base.slice(0, -sfx.length)
      : base.replace(/\.[^.]*$/, "")
  ).slice(0, 120 - sfx.length);
  return stem ? `${stem}${sfx}` : null;
};
export const privateFileExportName = (type: string, fileName?: string) => {
  const ext = EXT[type] ?? "jpg";
  return (
    (fileName !== undefined ? sanitizeExportFileName(fileName, ext) : null) ??
    `${type === PDF_TYPE ? "linky-document" : "linky-image"}.${ext}`
  );
};
export interface PickedFile {
  readonly name: string;
  readonly type: string;
  readonly size: number;
  readonly arrayBuffer: () => Promise<ArrayBuffer>;
}
export interface EncodedJpeg {
  readonly size: number;
  readonly bytes: () => Promise<Uint8Array>;
}
export interface DecodedImage {
  readonly width: number;
  readonly height: number;
  readonly toJpeg: (w: number, h: number, q: number) => Promise<EncodedJpeg>;
}
export interface BlossomServer {
  readonly url: string;
  readonly proxyUrl: () => string | null;
}
const MAX_SRC = 20 * 1024 * 1024;
const MAX_OUT = 2 * 1024 * 1024;
const isSec = S.is(LSTR.NostrSecretKey);
const isPdf = (f: Pick<PickedFile, "name" | "type">) =>
  isPdfFileType(f.type) || (f.type === "" && /\.pdf$/i.test(f.name));
export const getChatAttachmentRejection = (
  f: Pick<PickedFile, "name" | "type" | "size">,
): I18nKey | null =>
  isPdf(f)
    ? f.size > MAX_OUT
      ? "chatPdfTooLarge"
      : null
    : !f.type.startsWith("image/")
      ? "chatAttachmentUnsupported"
      : f.size > MAX_SRC
        ? "chatImageTooLarge"
        : null;
export const putBlossomBlob = async (p: {
  blossom: BlossomServer;
  body: ArrayBuffer;
  contentType: string;
  hash: string;
  secretKey: LSTR.NostrSecretKey;
  proxyHeaders?: Record<string, string>;
  directHeaders?: Record<string, string>;
}) => {
  const base = p.blossom.url.replace(/\/+$/, "");
  const headers: Record<string, string> = {
    Authorization: LSTR.makeBlossomUploadAuthHeader(
      { sha256: p.hash, serverDomain: new URL(base).hostname.toLowerCase() },
      p.secretKey,
      LSTR.UnixSeconds.make(T.nowSeconds()),
    ),
    "Content-Type": p.contentType,
    ...p.directHeaders,
  };
  let res: Response;
  try {
    res = await fetch(`${base}/upload`, {
      method: "PUT",
      headers,
      body: p.body,
    });
  } catch (e) {
    const proxy = p.blossom.proxyUrl();
    if (proxy === null) throw e;
    res = await fetch(proxy, {
      method: "PUT",
      headers: { ...headers, "X-SHA-256": p.hash, ...p.proxyHeaders },
      body: p.body,
    });
  }
  if (!res.ok) throw new Error(`upload-failed:${res.status}`);
  const j: unknown = await res.json();
  const url = T.isRecord(j) ? ne(j.url) : null;
  const sha = T.isRecord(j) ? ne(j.sha256) : null;
  if (!url || !sha) throw new Error("upload-invalid-response");
  if (sha.toLowerCase() !== p.hash) throw new Error("upload-hash-mismatch");
  return { sha256: sha, url };
};
const prepare = async <F extends PickedFile>(
  file: F,
  decode: (f: F) => Promise<DecodedImage>,
) => {
  if (isPdf(file)) {
    if (file.size > MAX_OUT) throw new Error("chat-file-too-large");
    const fn = file.name.trim();
    return {
      bytes: new Uint8Array(await file.arrayBuffer()),
      fileType: PDF_TYPE,
      ...(fn ? { fileName: fn } : {}),
    };
  }
  if (!file.type.startsWith("image/"))
    throw new Error("chat-image-unsupported");
  if (file.size > MAX_SRC) throw new Error("chat-image-too-large");
  const img = await decode(file);
  for (
    let side = 1280, q = 0.8;
    side >= 480;
    side = Math.floor(side * 0.8), q = Math.max(0.62, q - 0.06)
  ) {
    const s = Math.min(1, side / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * s));
    const height = Math.max(1, Math.round(img.height * s));
    const jpeg = await img.toJpeg(width, height, q);
    if (jpeg.size <= MAX_OUT)
      return {
        bytes: await jpeg.bytes(),
        fileType: "image/jpeg",
        height,
        width,
      };
  }
  throw new Error("chat-image-too-large");
};
export const makePrivateFileUpload =
  <F extends PickedFile>(cfg: {
    readonly decodeImage: (f: F) => Promise<DecodedImage>;
    readonly blossom: BlossomServer;
  }) =>
  async (file: F, auth: { privateKey: Uint8Array }) => {
    const src = await prepare(file, cfg.decodeImage);
    const key = crypto.getRandomValues(new Uint8Array(32));
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const buf = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: copyToArrayBuffer(nonce) },
      await aesKey(key, "encrypt"),
      copyToArrayBuffer(src.bytes),
    );
    const stored = enc.encode(T.encodeBase64Url(new Uint8Array(buf)));
    const sha = sha256Hex(stored);
    if (!isSec(auth.privateKey)) throw new Error("chat-image-auth-failed");
    const { url } = await putBlossomBlob({
      blossom: cfg.blossom,
      body: copyToArrayBuffer(stored),
      contentType: "text/plain;charset=UTF-8",
      hash: sha,
      secretKey: auth.privateKey,
    });
    return new LSTR.PrivateImage({
      encryptedSha256: sha,
      encryptedSize: stored.byteLength,
      encryptionAlgorithm: "aes-gcm",
      fileType: src.fileType,
      key: bytesToHex(key),
      nonce: bytesToHex(nonce),
      originalSha256: sha256Hex(src.bytes),
      storageEncoding: "base64",
      url,
      ...("width" in src ? { width: src.width, height: src.height } : {}),
      ...("fileName" in src && src.fileName !== undefined
        ? { fileName: src.fileName }
        : {}),
    });
  };
export const buildPushNotificationTitle = (a: {
  contactName?: OptStr;
  senderPubkey?: string | undefined;
  recipientIdentifier?: string | undefined;
  title?: string | undefined;
}) => {
  const cn = (a.contactName ?? "").trim();
  if (cn) return `Linky - ${cn}`;
  const pk = LSTR.parsePubkey(a.senderPubkey ?? "");
  const sl = pk ? T.formatShortNpub(LSTR.encodeNpub(pk)) : "";
  if (sl) return `Linky - ${sl}`;
  const rl = T.formatShortNpub(
    T.normalizeProfileName(a.recipientIdentifier ?? ""),
  );
  return rl
    ? `Linky - ${rl}`
    : T.normalizeProfileName(a.title ?? "") || "Linky";
};
export interface PushedWrapCopy {
  readonly body: string;
  readonly isCashu: boolean;
  readonly isPaymentNotice: boolean;
  readonly senderPubkey: Pk | null;
}
// readyToSend|readyToReceive|completed|denied|refunded|updated
const ONCHAIN: Record<BL.LangKey, string> = {
  cs: "Připraveno: zaplaťte {total} a do vaší bitcoinové peněženky odešleme {amount}.|Připraveno: pošlete {total} ze své bitcoinové peněženky.|Vaše on-chain transakce je dokončená|Vaše on-chain transakce byla zamítnuta|Peníze z vaší on-chain transakce byly vráceny|Vaše on-chain transakce byla aktualizována",
  de: "Bereit: Zahle {total}, um {amount} an deine Bitcoin-Wallet zu senden.|Bereit: Sende {total} von deiner Bitcoin-Wallet.|Deine On-Chain-Transaktion ist abgeschlossen|Deine On-Chain-Transaktion wurde abgelehnt|Deine On-Chain-Transaktion wurde erstattet|Deine On-Chain-Transaktion wurde aktualisiert",
  pt: "Pronto: pague {total} para enviar {amount} para sua carteira bitcoin.|Pronto: envie {total} da sua carteira bitcoin.|Sua transação on-chain foi concluída|Sua transação on-chain foi recusada|Sua transação on-chain foi reembolsada|Sua transação on-chain foi atualizada",
  sk: "Pripravené: zaplaťte {total} a do vašej bitcoinovej peňaženky odošleme {amount}.|Pripravené: pošlite {total} zo svojej bitcoinovej peňaženky.|Vaša on-chain transakcia je dokončená|Vaša on-chain transakcia bola zamietnutá|Peniaze z vašej on-chain transakcie boli vrátené|Vaša on-chain transakcia bola aktualizovaná",
  en: "Ready: pay {total} to send {amount} to your bitcoin wallet.|Ready: send {total} from your bitcoin wallet.|Your on-chain transaction is complete|Your on-chain transaction was declined|Your on-chain transaction was refunded|Your on-chain transaction was updated",
};
const onchainCopy = (l: OptStr, u: OnchainTransferUpdate) => {
  const c = ONCHAIN[BL.langKey(l)].split("|");
  const s = (a: number) => `${T.formatInteger(a, l ?? undefined)} sat`;
  if (u.status === "accepted")
    return (u.depositAddress === undefined ? c[0]! : c[1]!)
      .replace("{total}", s(u.sendAmount))
      .replace("{amount}", s(u.sendAmount - u.fee));
  if (u.status === "completed")
    return u.depositAddress === undefined ? c[2]! : c[5]!;
  return u.status === "denied"
    ? c[3]!
    : u.status === "refunded"
      ? c[4]!
      : c[5]!;
};
export const truncateNotificationBody = (v: string) => {
  const n = v.trim();
  return n.length <= 140 ? n : `${n.slice(0, 140)}…`;
};
export const pushedWrapCopy = (
  ev: LSTR.WrapInboxEvent,
  opts: { readonly language: OptStr; readonly operatorPubkey: Pk | null },
): PushedWrapCopy | null => {
  const l = opts.language;
  const mk = (
    body: string,
    senderPubkey: Pk | null,
    isCashu = false,
    isPaymentNotice = false,
  ): PushedWrapCopy => ({ body, isCashu, isPaymentNotice, senderPubkey });
  if (ev._tag === "PaymentNoticeReceived")
    return mk(
      ev.context === "bank_payment_offer"
        ? BL.getBankPaymentReimbursementCopyForLanguage(l)
        : BL.getReceivedMoneyCopyForLanguage(l),
      ev.from,
      false,
      true,
    );
  if (ev._tag === "BankOfferSnapshotReceived")
    return mk(
      ev.text ?? PP.bankPaymentOfferMessageText(ev.amountText, ev.status),
      ev.from,
    );
  if (ev._tag === "ChatMessageReceived") {
    const b = ev.body;
    if (
      b._tag === "TokenBody" ||
      (b._tag === "TextBody" && BL.extractCashuTokenFromText(b.text) !== null)
    )
      return mk(BL.getReceivedMoneyCopyForLanguage(l), ev.from, true);
    if (b._tag === "ImageBody")
      return mk(
        BL.getChatAttachmentCopyForLanguage(
          l,
          b.image.fileType === PDF_TYPE ? "pdf" : "image",
        ),
        ev.from,
      );
    if (b._tag === "TextBody")
      return mk(
        truncateNotificationBody(
          BL.getChatTextNotificationCopyForLanguage(l, b.text),
        ),
        ev.from,
      );
  }
  if (ev._tag === "AppMessageReceived") {
    const u = T.operatorTransferUpdate(ev, opts.operatorPubkey);
    return u ? mk(onchainCopy(l, u), null) : null;
  }
  return null;
};
export type ReactionInboxEvent =
  | LSTR.ReactionAdded
  | LSTR.OwnReactionConfirmed
  | LSTR.ReactionRetracted
  | LSTR.OwnRetractionConfirmed;
type Deferrable = LSTR.ReactionAdded | LSTR.OwnReactionConfirmed;
type RxSession = {
  deferredReactions: Map<LSTR.RumorId, Deferrable>;
  retractedReactions: Map<LSTR.RumorId, Pk>;
};
export interface ReactionInboxContext {
  appendLocalNostrReaction: T.AppendLocalNostrReaction;
  identitySinceSec: number | null;
  isBlockedPubkey: (pubkey: string) => boolean;
  knownReactionKeys: ReadonlySet<string>;
  messages: Arr<Msg>;
  myPubkey: Pk;
  reactions: Arr<Rx>;
  softDeleteLocalNostrReactionsByWrapIds: (
    ids: Arr<string>,
  ) => Promise<WriteOutcome>;
  state: RxSession;
  storeRetractedReaction: (id: LSTR.RumorId, pk: Pk) => Promise<WriteOutcome>;
  updateLocalNostrReaction: T.UpdateLocalNostrReaction;
  visibleSinceSec: number | null;
}
export const createReactionInboxSessionState = (): RxSession => ({
  deferredReactions: new Map(),
  retractedReactions: new Map(),
});
export const reactionKey = (pk: Pk, id: LSTR.RumorId) => `${pk}/${id}`;
export const storedReactionKey = (pk: string | null, w: string | null) =>
  LSTR.isPubkey(pk) && LSTR.isRumorId(w) ? reactionKey(pk, w) : null;
const reactorOf = (e: Deferrable, ctx: ReactionInboxContext) =>
  e._tag === "ReactionAdded" ? e.from : ctx.myPubkey;
const applyOrDefer = (
  ev: Deferrable,
  ctx: ReactionInboxContext,
): Promise<WriteOutcome> | "deferred" => {
  const pk = reactorOf(ev, ctx);
  if (ev._tag === "ReactionAdded" && ctx.isBlockedPubkey(ev.from))
    return FOR_NOW;
  if (ctx.identitySinceSec !== null && ev.sentAt < ctx.identitySinceSec)
    return NO_WRITE;
  if (ctx.visibleSinceSec !== null && ev.sentAt < ctx.visibleSinceSec)
    return FOR_NOW;
  if (ctx.state.retractedReactions.get(ev.reactionId) === pk) return NO_WRITE;
  const byW = ctx.reactions.find((r) => tr(r.wrapId) === ev.reactionId);
  if (byW)
    return (byW.status ?? "sent") === "pending"
      ? ctx.updateLocalNostrReaction(byW.id, { status: "sent" })
      : NO_WRITE;
  if (ctx.knownReactionKeys.has(reactionKey(pk, ev.reactionId)))
    return NO_WRITE;
  const cid = ev._tag === "OwnReactionConfirmed" ? ev.clientId : null;
  const byC =
    cid !== null
      ? ctx.reactions.find((r) => tr(r.clientId) === cid)
      : undefined;
  if (byC)
    return ctx.updateLocalNostrReaction(byC.id, {
      emoji: ev.emoji,
      messageId: ev.target,
      reactorPubkey: pk,
      status: "sent",
      wrapId: ev.reactionId,
    });
  if (
    ctx.reactions.some(
      (r) =>
        tr(r.messageId) === ev.target &&
        tr(r.reactorPubkey) === pk &&
        tr(r.emoji) === ev.emoji,
    )
  )
    return NO_WRITE;
  const tgt = ctx.messages.find((m) => tr(m.rumorId) === ev.target);
  if (!tgt || Conta.isUnknownContactId(tgt.contactId)) {
    const def = ctx.state.deferredReactions;
    def.set(ev.reactionId, ev);
    if (def.size > 1000) def.delete(def.keys().next().value!);
    return "deferred";
  }
  return ctx.appendLocalNostrReaction({
    createdAtSec: ev.sentAt,
    emoji: ev.emoji,
    messageId: ev.target,
    reactorPubkey: pk,
    status: "sent",
    wrapId: ev.reactionId,
    ...(cid !== null ? { clientId: cid } : {}),
  }).written;
};
export const processReactionInboxEvent = (
  ev: ReactionInboxEvent,
  ctx: ReactionInboxContext,
) => {
  if (ev._tag === "ReactionAdded" || ev._tag === "OwnReactionConfirmed") {
    const res = applyOrDefer(ev, ctx);
    return res === "deferred" ? FOR_NOW : res;
  }
  const pk = ev._tag === "ReactionRetracted" ? ev.from : ctx.myPubkey;
  const owned: string[] = [];
  const tombs: Promise<WriteOutcome>[] = [];
  const ok = pk === ctx.myPubkey || !ctx.isBlockedPubkey(pk);
  for (const id of ev.reactionIds) {
    ctx.state.retractedReactions.set(id, pk);
    const def = ctx.state.deferredReactions.get(id);
    if (def && reactorOf(def, ctx) === pk)
      ctx.state.deferredReactions.delete(id);
    const rows = ctx.reactions.filter((r) => tr(r.wrapId) === id);
    if (rows.some((r) => tr(r.reactorPubkey) === pk)) owned.push(id);
    else if (
      ok &&
      !rows.length &&
      !ctx.knownReactionKeys.has(reactionKey(pk, id))
    )
      tombs.push(ctx.storeRetractedReaction(id, pk));
  }
  return allWrites([
    ...tombs,
    owned.length ? ctx.softDeleteLocalNostrReactionsByWrapIds(owned) : NO_WRITE,
    ok ? NO_WRITE : FOR_NOW,
  ]);
};
export const retryDeferredReactions = (ctx: ReactionInboxContext) => {
  const pending = [...ctx.state.deferredReactions.values()];
  ctx.state.deferredReactions.clear();
  return allWrites(
    pending.map((ev) => {
      const r = applyOrDefer(ev, ctx);
      return r === "deferred"
        ? NO_WRITE
        : r.then((o) => (o.ok ? { ok: true } : o));
    }),
  );
};
export interface SeenReceiptInboxContext {
  advanceContactPeerSeen: (
    cid: string,
    w: PeerSeenWindow,
  ) => Promise<WriteOutcome>;
  findContactId: (pk: string) => string | null;
  getPeerSeenWindow: (cid: string) => PeerSeenWindow | null;
  identitySinceSec: number | null;
  isBlockedPubkey: (pk: string) => boolean;
  nowSec: number;
  recordSentSeenReceipt: (pk: string, upTo: number, since: number) => boolean;
}
export const applySeenReceiptReceived = (
  ev: LSTR.SeenReceiptReceived,
  ctx: SeenReceiptInboxContext,
) => {
  if (ctx.isBlockedPubkey(ev.from)) return FOR_NOW;
  if (ctx.identitySinceSec !== null && ev.sentAt < ctx.identitySinceSec)
    return NO_WRITE;
  const cid = ctx.findContactId(ev.from);
  if (cid === null) return FOR_NOW;
  const cur = ctx.getPeerSeenWindow(cid);
  const upTo = Math.min(ev.seenUpToSec, ctx.nowSec + 86_400);
  return ev.sinceSec >= upTo || (cur && upTo <= cur.seenUpToSec)
    ? NO_WRITE
    : ctx.advanceContactPeerSeen(cid, {
        sinceSec: ev.sinceSec,
        seenUpToSec: upTo,
      });
};
export const applyOwnSeenReceiptConfirmed = (
  ev: LSTR.OwnSeenReceiptConfirmed,
  ctx: SeenReceiptInboxContext,
) =>
  ctx.recordSentSeenReceipt(ev.to, ev.seenUpToSec, ev.sinceSec)
    ? NO_WRITE
    : FOR_NOW;
type View = {
  readonly messages: Arr<ObsMsg>;
  readonly observedIds: ReadonlySet<string>;
  readonly sinceSec: number;
};
const DELAYS = [2_000, 5_000, 15_000] as const;
export const makeSeenReceiptSender = (deps: {
  readonly confirmed: () => Arr<PeerSeenWindow>;
  readonly record: (w: PeerSeenWindow) => void;
  readonly send: (wNow: () => PeerSeenWindow | null) => Promise<boolean>;
  readonly schedule: (retry: () => void, ms: number) => () => void;
}) => {
  let view: View | null = null;
  let sending = false;
  let fails = 0;
  let cancel: (() => void) | null = null;
  const wNow = (): PeerSeenWindow | null => {
    if (!view) return null;
    const up = seenUpTo(
      view.messages,
      view.observedIds,
      view.sinceSec,
      deps.confirmed(),
    );
    return up === null ? null : { sinceSec: view.sinceSec, seenUpToSec: up };
  };
  const trySend = () => {
    if (sending || !wNow()) return;
    cancel?.();
    cancel = null;
    sending = true;
    let asked = false;
    let pub: PeerSeenWindow | null = null;
    void deps
      .send(() => {
        asked = true;
        return (pub = wNow());
      })
      .then((ok) => {
        sending = false;
        if (ok && pub) {
          fails = 0;
          deps.record(pub);
        } else if (!asked || pub) {
          const d = DELAYS[(fails += 1) - 1];
          if (view && d !== undefined)
            cancel = deps.schedule(() => {
              cancel = null;
              trySend();
            }, d);
          return;
        }
        trySend();
      });
  };
  return {
    update: (next: View | null) => {
      view = next;
      if (view) return trySend();
      cancel?.();
      cancel = null;
    },
  };
};
export interface SentSeenReceipts {
  readonly windowsOf: (peer: string) => Arr<PeerSeenWindow>;
  readonly record: (peer: string, win: PeerSeenWindow) => boolean;
}
const decPos = S.decodeUnknownOption(
  S.fromJsonString(
    S.Record(
      S.String,
      S.Union([
        T.PositiveFiniteNumber,
        S.Array(S.Tuple([T.PositiveFiniteNumber, T.PositiveFiniteNumber])),
      ]),
    ),
  ),
);
export const kvSentSeenReceipts = (kv: KV, pk: Pk): SentSeenReceipts => {
  const key = `linky.seen_receipts_sent.${pk}`;
  const raw = O.getOrElse(decPos(kv.getItem(key) ?? ""), () => ({}));
  const wins = new Map<string, Arr<PeerSeenWindow>>(
    Object.entries(raw).map(([p, v]) => [
      p,
      typeof v === "number"
        ? [{ sinceSec: v, seenUpToSec: v }]
        : v.map(([sinceSec, seenUpToSec]) => ({ sinceSec, seenUpToSec })),
    ]),
  );
  let stored = true;
  return {
    windowsOf: (peer) => wins.get(peer) ?? [],
    record: (peer, win) => {
      const before = wins.get(peer) ?? [];
      const after = mergeSeenWin(before, win);
      if (JSON.stringify(after) === JSON.stringify(before)) return stored;
      wins.set(peer, after);
      return (stored = kv.trySetItem(
        key,
        JSON.stringify(
          Object.fromEntries(
            [...wins].map(([p, ws]) => [
              p,
              ws.map((w) => [w.sinceSec, w.seenUpToSec]),
            ]),
          ),
        ),
      ));
    },
  };
};
