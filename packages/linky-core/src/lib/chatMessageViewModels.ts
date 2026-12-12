import * as LSTR from "@linky-fit/linkstr";
import * as PP from "@linky-fit/proxy-payment";
import type { Translate } from "../i18n/index";
import type * as T from "../types/appTypes";
import { boundedMemo } from "../utils/boundedMemo";
import { formatChatDayLabel, normalizeLocale } from "../utils/formatting";
import { normalizeNpubIdentifier } from "../utils/nostrNpub";
import { sameItems, shallowEqual } from "../utils/structuralSharing";
import { trimString as tr } from "../utils/validation";
import { formatChatMessagePreviewText as fmtPrev } from "./chatMessageDisplay";
import { isDeletedMessage } from "./deletedMessage";
import { parseIdentityChangeMessageContent as parseIdChg } from "./identityChangeMessage";
import * as PRM from "./paymentRequestMessage";
import * as PRS from "./paymentRequestStatus";
import { parsePrivateImageMessage } from "./privateImageMessage";
import { getCashuTokenMessageInfo as readTok } from "./tokenMessageInfo";
import { isStandaloneCashuTokenMessage as isSoloTok } from "./tokenText";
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
const NPUB_RE =
  /^(?:nostr:)?npub1[023456789acdefghjklmnpqrstuvwxyz]+(?:@npub\.cash)?$/i;
const ENT_RE =
  /(?:nostr:)?npub1[023456789acdefghjklmnpqrstuvwxyz]+(?:@npub\.cash)?|cashu[0-9A-Za-z_-]+={0,2}|(?:https?:\/\/|www\.)[^\s<>"']+/gi;
const parseLink = (raw: string) => {
  let s = raw.replace(/[.,!?;:]+$/, "");
  for (const [o, c] of BR)
    while (s.endsWith(c) && s.split(c).length > s.split(o).length)
      s = s.slice(0, -1);
  if (!s) return null;
  try {
    const u = new URL(/^www\./i.test(s) ? `https://${s}` : s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname.includes(".") && u.hostname !== "localhost") return null;
    return {
      displayText: s,
      trailingText: raw.slice(s.length),
      url: u.toString(),
    };
  } catch {
    return null;
  }
};
const parseEntities = (text: string): readonly InlineEntity[] => {
  const out: InlineEntity[] = [];
  let cur = 0;
  for (const m of text.matchAll(ENT_RE)) {
    const raw = m[0];
    const start = m.index;
    if (start > cur) out.push({ kind: "text", text: text.slice(cur, start) });
    const link = parseLink(raw);
    const npub = NPUB_RE.test(raw) ? normalizeNpubIdentifier(raw) : null;
    const item: InlineEntity = link
      ? { kind: "link", start, ...link }
      : npub
        ? { kind: "npub", start, text: raw, npub }
        : { kind: "token", start, text: raw };
    out.push(item);
    cur = start + raw.length;
  }
  if (cur < text.length) out.push({ kind: "text", text: text.slice(cur) });
  return out;
};
const parseMsg = boundedMemo((c: string) => {
  const isCashuToken = readTok(c) !== null;
  const bankPaymentOfferInfo = PP.decodeBankPaymentOffer(c);
  const declineInfo = PRM.parseLinkyPaymentRequestDeclineMessage(c);
  const paymentRequestInfo = PRM.parseCashuPaymentRequestMessage(c);
  const privateImageInfo = parsePrivateImageMessage(c);
  const sharedListing = LSTR.parseSharedListingMessage(c);
  const isStandaloneCashuToken = isSoloTok(c);
  const inlineEntities = parseEntities(sharedListing?.note ?? c);
  const link = inlineEntities.find((e) => e.kind === "link");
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
    isIdentityChange: parseIdChg(c) !== null,
    linkPreviewUrl: hide ? null : (link?.url ?? null),
    paymentRequestInfo,
    privateImageInfo,
    sharedListing,
  };
}, 5_000);
const isPay = (p: ReturnType<typeof parseMsg>) =>
  p.isCashuToken ||
  Boolean(p.paymentRequestInfo || p.bankPaymentOfferInfo || p.declineInfo);
export const canEditChatMessage = (m: T.LocalNostrMessage): boolean => {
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
const NO_RX: readonly T.ChatReactionChip[] = [];
const rxCache = new WeakMap<
  readonly T.LocalNostrReaction[],
  { own: string | null; chips: readonly T.ChatReactionChip[] }
>();
const rxChips = (
  rx: readonly T.LocalNostrReaction[] | undefined,
  ownPk: string | null,
): readonly T.ChatReactionChip[] => {
  if (!rx) return NO_RX;
  const hit = rxCache.get(rx);
  if (hit?.own === ownPk) return hit.chips;
  const own = tr(ownPk);
  const latest = new Map<string, T.LocalNostrReaction>();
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
  bankPaymentOfferMessages: T.LocalNostrMessage[];
  cashuBalanceAfterMelt: number;
  cashuIsBusy: boolean;
  chatMessages: T.LocalNostrMessage[];
  chatOwnPubkeyHex: string | null;
  formatDisplayedAmountText: (amount: number) => string;
  lang: string;
  peerSeenSinceSec: number;
  peerSeenUpToSec: number;
  reactionsByMessageId: ReadonlyMap<string, T.LocalNostrReaction[]>;
  receivedSatByRequestId: PRS.ReceivedSatByRequestId;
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
const joins = (
  a: T.LocalNostrMessage | null,
  b: T.LocalNostrMessage | null,
) => {
  if (!a || !b || a.direction !== b.direction) return false;
  const at = a.createdAtSec || 0;
  const bt = b.createdAtSec || 0;
  return bt - at < 300 && dayKey(at) === dayKey(bt);
};
const buildFresh = (inp: ChatMessageViewModelInputs) => {
  const loc = normalizeLocale(inp.lang);
  const msgs = inp.chatMessages;
  const start =
    inp.tailCount !== undefined && inp.tailCount < msgs.length
      ? Math.max(0, msgs.length - inp.tailCount)
      : 0;
  const byR = new Map<string, T.LocalNostrMessage>();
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
  const ans = PRS.paymentRequestAnswersByRumorId(
    msgs,
    inp.receivedSatByRequestId,
  );
  const noticeOf = (
    m: T.LocalNostrMessage,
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
    if (!acc) return null;
    return info.status === "accepted"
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
    const reqSt: PRS.PaymentRequestStatus = ans.get(rid) ?? "requested";
    const rTo = tr(m.replyToId);
    const fb = tr(m.replyToContent) || null;
    const rep = rTo ? byR.get(rTo) : null;
    const del = isDeletedMessage(m);
    const replyQuoteText =
      rTo || fb
        ? fmtPrev({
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
    const edTxt = m.isEdited ? ` · ${inp.t("chatEdited")}` : "";
    const pTxt = pend ? ` · ${inp.t("chatPendingShort")}` : "";
    const timeText = showTime ? `${fmtTime(loc, at)}${edTxt}${pTxt}` : "";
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
        ? formatChatDayLabel(at * 1000, inp.lang, inp.t)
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
  shallowEqual(a, b) ||
  (shallowEqual(a.message, b.message) &&
    shallowEqual({ ...a, message: b.message }, b));
export const buildChatMessageViewModels = (
  inputs: ChatMessageViewModelInputs,
  prev?: readonly ChatMessageViewModel[],
): readonly ChatMessageViewModel[] => {
  const next = buildFresh(inputs);
  if (!prev?.length) return next;
  const byId = new Map(prev.map((vm) => [vm.message.id, vm]));
  const shared = next.map((vm) => {
    const b = byId.get(vm.message.id);
    return b && sameVm(b, vm) ? b : vm;
  });
  return sameItems(prev, shared) ? prev : shared;
};
export const createChatMessageViewModelsBuilder = () => {
  let prev: readonly ChatMessageViewModel[] | undefined;
  return (inputs: ChatMessageViewModelInputs) =>
    (prev = buildChatMessageViewModels(inputs, prev));
};
