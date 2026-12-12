import {
  decodeBankPaymentOffer,
  type BankPaymentOfferInfo,
} from "@linky-fit/proxy-payment";
import {
  parseSharedListingMessage,
  type SharedListingMessage,
} from "@linky-fit/linkstr";
import type { Translate } from "../i18n/index";
import { boundedMemo } from "../utils/boundedMemo";
import { formatChatDayLabel, normalizeLocale } from "../utils/formatting";
import { normalizeNpubIdentifier } from "../utils/nostrNpub";
import { sameItems, shallowEqual } from "../utils/structuralSharing";
import { trimString } from "../utils/validation";
import type {
  ChatReactionChip,
  LocalNostrMessage,
  LocalNostrReaction,
} from "../types/appTypes";
import { formatChatMessagePreviewText } from "./chatMessageDisplay";
import { isDeletedMessage } from "./deletedMessage";
import { parseIdentityChangeMessageContent } from "./identityChangeMessage";
import {
  parseCashuPaymentRequestMessage,
  parseLinkyPaymentRequestDeclineMessage,
  type CashuPaymentRequestMessageInfo,
} from "./paymentRequestMessage";
import {
  paymentRequestAnswersByRumorId,
  type PaymentRequestStatus,
  type ReceivedSatByRequestId,
} from "./paymentRequestStatus";
import { parsePrivateImageMessage } from "./privateImageMessage";
import { getCashuTokenMessageInfo as readCashuTokenMessageInfo } from "./tokenMessageInfo";
import { isStandaloneCashuTokenMessage } from "./tokenText";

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

const BRACKET_PAIRS = [
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
] as const;

const normalizeMessageLinkMatch = (
  rawMatch: string,
): { displayText: string; trailingText: string; url: string } | null => {
  let displayText = rawMatch.replace(/[.,!?;:]+$/, "");
  for (const [open, close] of BRACKET_PAIRS) {
    while (
      displayText.endsWith(close) &&
      displayText.split(close).length > displayText.split(open).length
    ) {
      displayText = displayText.slice(0, -1);
    }
  }
  if (!displayText) return null;
  try {
    const parsed = new URL(
      /^www\./i.test(displayText) ? `https://${displayText}` : displayText,
    );
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      (!parsed.hostname.includes(".") && parsed.hostname !== "localhost")
    )
      return null;
    return {
      displayText,
      trailingText: rawMatch.slice(displayText.length),
      url: parsed.toString(),
    };
  } catch {
    return null;
  }
};

const MESSAGE_NPUB_PATTERN =
  /^(?:nostr:)?npub1[023456789acdefghjklmnpqrstuvwxyz]+(?:@npub\.cash)?$/i;
const INLINE_ENTITY_PATTERN =
  /(?:nostr:)?npub1[023456789acdefghjklmnpqrstuvwxyz]+(?:@npub\.cash)?|cashu[0-9A-Za-z_-]+={0,2}|(?:https?:\/\/|www\.)[^\s<>"']+/gi;

const parseInlineEntities = (text: string): readonly InlineEntity[] => {
  const entities: InlineEntity[] = [];
  let cursor = 0;
  for (const match of text.matchAll(INLINE_ENTITY_PATTERN)) {
    const matched = match[0];
    const start = match.index;
    if (start > cursor)
      entities.push({ kind: "text", text: text.slice(cursor, start) });
    const link = normalizeMessageLinkMatch(matched);
    const npub = MESSAGE_NPUB_PATTERN.test(matched)
      ? normalizeNpubIdentifier(matched)
      : null;
    entities.push(
      link
        ? { kind: "link", start, ...link }
        : npub
          ? { kind: "npub", start, text: matched, npub }
          : { kind: "token", start, text: matched },
    );
    cursor = start + matched.length;
  }
  if (cursor < text.length)
    entities.push({ kind: "text", text: text.slice(cursor) });
  return entities;
};

interface ParsedChatMessage {
  bankPaymentOfferInfo: BankPaymentOfferInfo | null;
  declineInfo: ReturnType<typeof parseLinkyPaymentRequestDeclineMessage>;
  hasCashuText: boolean;
  hasNpubText: boolean;
  isCashuToken: boolean;
  isIdentityChange: boolean;
  isStandaloneCashuToken: boolean;
  inlineEntities: readonly InlineEntity[];
  linkPreviewUrl: string | null;
  paymentRequestInfo: CashuPaymentRequestMessageInfo | null;
  privateImageInfo: ReturnType<typeof parsePrivateImageMessage>;
  sharedListing: SharedListingMessage | null;
}

const parseChatMessageContent = boundedMemo(
  (content: string): ParsedChatMessage => {
    const isCashuToken = readCashuTokenMessageInfo(content) !== null;
    const bankPaymentOfferInfo = decodeBankPaymentOffer(content);
    const declineInfo = parseLinkyPaymentRequestDeclineMessage(content);
    const paymentRequestInfo = parseCashuPaymentRequestMessage(content);
    const privateImageInfo = parsePrivateImageMessage(content);
    const sharedListing = parseSharedListingMessage(content);
    const isStandaloneCashuToken = isStandaloneCashuTokenMessage(content);
    const inlineEntities = parseInlineEntities(sharedListing?.note ?? content);
    const firstLink = inlineEntities.find((e) => e.kind === "link");
    return {
      bankPaymentOfferInfo,
      declineInfo,
      hasCashuText: isCashuToken || /cashu/i.test(content),
      hasNpubText: /npub1/i.test(content),
      inlineEntities,
      isCashuToken,
      isIdentityChange: parseIdentityChangeMessageContent(content) !== null,
      isStandaloneCashuToken,
      linkPreviewUrl:
        paymentRequestInfo ||
        bankPaymentOfferInfo ||
        declineInfo ||
        privateImageInfo ||
        isStandaloneCashuToken
          ? null
          : (firstLink?.url ?? null),
      paymentRequestInfo,
      privateImageInfo,
      sharedListing,
    };
  },
  5_000,
);

export const canEditChatMessage = (message: LocalNostrMessage): boolean => {
  const parsed = parseChatMessageContent(message.content);
  return (
    message.direction === "out" &&
    Boolean((message.rumorId ?? "").trim()) &&
    !isDeletedMessage(message) &&
    !parsed.isCashuToken &&
    !parsed.paymentRequestInfo &&
    !parsed.privateImageInfo &&
    !parsed.bankPaymentOfferInfo &&
    !parsed.declineInfo &&
    !parsed.sharedListing
  );
};

const NO_REACTIONS: readonly ChatReactionChip[] = [];
const chipsByReactions = new WeakMap<
  readonly LocalNostrReaction[],
  { ownPubkeyHex: string | null; chips: readonly ChatReactionChip[] }
>();

const aggregateReactions = (
  reactions: readonly LocalNostrReaction[],
  ownPubkey: string | null,
): ChatReactionChip[] => {
  const own = trimString(ownPubkey);
  const latestByUser = new Map<string, LocalNostrReaction>();
  for (const r of reactions) {
    const reactor = trimString(r.reactorPubkey);
    const prev = reactor ? latestByUser.get(reactor) : undefined;
    if (reactor && (!prev || r.createdAtSec > prev.createdAtSec))
      latestByUser.set(reactor, r);
  }
  const buckets = new Map<string, { count: number; reactedByMe: boolean }>();
  for (const r of latestByUser.values()) {
    const emoji = trimString(r.emoji);
    const reactor = trimString(r.reactorPubkey);
    if (!emoji || !reactor) continue;
    const b = buckets.get(emoji) ?? { count: 0, reactedByMe: false };
    b.count += 1;
    if (own && reactor === own) b.reactedByMe = true;
    buckets.set(emoji, b);
  }
  return [...buckets.entries()]
    .map(([emoji, b]) => ({ emoji, ...b }))
    .sort((a, b) => b.count - a.count || a.emoji.localeCompare(b.emoji));
};

const reactionChipsFor = (
  reactions: readonly LocalNostrReaction[] | undefined,
  ownPubkeyHex: string | null,
): readonly ChatReactionChip[] => {
  if (!reactions) return NO_REACTIONS;
  const cached = chipsByReactions.get(reactions);
  if (cached?.ownPubkeyHex === ownPubkeyHex) return cached.chips;
  const chips = aggregateReactions(reactions, ownPubkeyHex);
  chipsByReactions.set(reactions, { ownPubkeyHex, chips });
  return chips;
};

type ChatGroupPosition = "single" | "first" | "middle" | "last";

export interface ChatMessageViewModel extends ParsedChatMessage {
  bankPaymentOfferPeerNotice: BankPaymentOfferPeerNotice | null;
  canActOnPaymentRequest: boolean;
  canDelete: boolean;
  canEdit: boolean;
  canReplyOrReact: boolean;
  canSettleBankPaymentOffer: boolean;
  daySeparatorLabel: string | null;
  groupPosition: ChatGroupPosition;
  isSeen: boolean;
  message: LocalNostrMessage;
  payPaymentRequestDisabled: boolean;
  paymentRequestStatus: PaymentRequestStatus | null;
  reactions: readonly ChatReactionChip[];
  replyQuoteText: string | null;
  showTime: boolean;
  timeText: string;
}

interface IndexedBankPaymentOffer {
  contactId: string;
  info: BankPaymentOfferInfo;
  updatedAtSec: number;
}

const OFFER_FINAL_STATUSES = new Set([
  "accepted_by_other",
  "bank_details_sent",
  "bank_paid",
  "canceled",
  "settled",
]);
const OFFER_PRIORITY_STATUSES = new Set([
  "bank_details_sent",
  "bank_paid",
  "settled",
]);

const getBankPaymentOfferPeerNotice = (
  message: LocalNostrMessage,
  offerInfo: BankPaymentOfferInfo | null,
  offersById: Map<string, IndexedBankPaymentOffer[]>,
): BankPaymentOfferPeerNotice | null => {
  if (
    !offerInfo ||
    message.direction !== "out" ||
    OFFER_FINAL_STATUSES.has(offerInfo.status)
  )
    return null;

  const contactId = message.contactId.trim();
  const currentUpdatedAtSec =
    offerInfo.statusUpdatedAtSec || message.createdAtSec || 0;
  let otherAccepted = false;
  let otherHasPriority = false;

  for (const c of offersById.get(offerInfo.offerId) ?? []) {
    if (!c.contactId || c.contactId === contactId) continue;
    if (OFFER_PRIORITY_STATUSES.has(c.info.status)) {
      otherAccepted = true;
      otherHasPriority = true;
      break;
    }
    if (c.info.status !== "accepted") continue;
    otherAccepted = true;
    if (
      offerInfo.status === "accepted" &&
      (c.updatedAtSec < currentUpdatedAtSec ||
        (c.updatedAtSec === currentUpdatedAtSec &&
          c.contactId.localeCompare(contactId) < 0))
    ) {
      otherHasPriority = true;
    }
  }
  if (!otherAccepted) return null;
  return offerInfo.status === "accepted"
    ? otherHasPriority
      ? "backup_recipient"
      : null
    : "accepted_by_other";
};

export interface ChatMessageViewModelInputs {
  bankPaymentOfferMessages: LocalNostrMessage[];
  cashuBalanceAfterMelt: number;
  cashuIsBusy: boolean;
  chatMessages: LocalNostrMessage[];
  chatOwnPubkeyHex: string | null;
  formatDisplayedAmountText: (amount: number) => string;
  lang: string;
  peerSeenSinceSec: number;
  peerSeenUpToSec: number;
  reactionsByMessageId: ReadonlyMap<string, LocalNostrReaction[]>;
  receivedSatByRequestId: ReceivedSatByRequestId;
  t: Translate;
  tailCount?: number;
}

const timeFormatters = new Map<string, Intl.DateTimeFormat>();
const formatTime = (locale: string, sec: number): string => {
  let formatter = timeFormatters.get(locale);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, {
      hour: "2-digit",
      minute: "2-digit",
    });
    timeFormatters.set(locale, formatter);
  }
  return formatter.format(sec * 1000);
};

const dayKeyOf = (sec: number): string => {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

const continuesRun = (
  a: LocalNostrMessage | null,
  b: LocalNostrMessage | null,
): boolean => {
  if (!a || !b || a.direction !== b.direction) return false;
  const at = a.createdAtSec || 0;
  const nextAt = b.createdAtSec || 0;
  return nextAt - at < 300 && dayKeyOf(at) === dayKeyOf(nextAt);
};

const sameViewModel = (
  a: ChatMessageViewModel,
  b: ChatMessageViewModel,
): boolean =>
  shallowEqual(a, b) ||
  (shallowEqual(a.message, b.message) &&
    shallowEqual({ ...a, message: b.message }, b));

export const buildChatMessageViewModels = (
  inputs: ChatMessageViewModelInputs,
  previous?: readonly ChatMessageViewModel[],
): readonly ChatMessageViewModel[] => {
  const next = buildFreshChatMessageViewModels(inputs);
  if (!previous?.length) return next;
  const prevById = new Map(previous.map((vm) => [vm.message.id, vm]));
  const shared = next.map((vm) => {
    const before = prevById.get(vm.message.id);
    return before && sameViewModel(before, vm) ? before : vm;
  });
  return sameItems(previous, shared) ? previous : shared;
};

export const createChatMessageViewModelsBuilder = (): ((
  inputs: ChatMessageViewModelInputs,
) => readonly ChatMessageViewModel[]) => {
  let previous: readonly ChatMessageViewModel[] | undefined;
  return (inputs) => {
    previous = buildChatMessageViewModels(inputs, previous);
    return previous;
  };
};

const buildFreshChatMessageViewModels = ({
  bankPaymentOfferMessages,
  cashuBalanceAfterMelt,
  cashuIsBusy,
  chatMessages,
  chatOwnPubkeyHex,
  formatDisplayedAmountText,
  lang,
  peerSeenSinceSec,
  peerSeenUpToSec,
  reactionsByMessageId,
  receivedSatByRequestId,
  t,
  tailCount,
}: ChatMessageViewModelInputs): ChatMessageViewModel[] => {
  const locale = normalizeLocale(lang);
  const startIndex =
    tailCount !== undefined && tailCount < chatMessages.length
      ? Math.max(0, chatMessages.length - tailCount)
      : 0;

  const byRumorId = new Map<string, LocalNostrMessage>();
  for (const m of chatMessages) {
    const id = (m.rumorId ?? "").trim();
    if (id) byRumorId.set(id, m);
  }

  const offersById = new Map<string, IndexedBankPaymentOffer[]>();
  for (const m of bankPaymentOfferMessages) {
    const info = parseChatMessageContent(m.content).bankPaymentOfferInfo;
    if (!info) continue;
    const entry = {
      contactId: m.contactId.trim(),
      info,
      updatedAtSec: info.statusUpdatedAtSec || m.createdAtSec || 0,
    };
    const list = offersById.get(info.offerId);
    if (list) list.push(entry);
    else offersById.set(info.offerId, [entry]);
  }

  const requestAnswerByRumorId = paymentRequestAnswersByRumorId(
    chatMessages,
    receivedSatByRequestId,
  );
  const visible =
    startIndex > 0 ? chatMessages.slice(startIndex) : chatMessages;

  return visible.map((message, offset) => {
    const index = startIndex + offset;
    const parsed = parseChatMessageContent(message.content);
    const rumorId = (message.rumorId ?? "").trim();
    const createdAtSec = message.createdAtSec || 0;
    const paymentRequestStatus: PaymentRequestStatus =
      requestAnswerByRumorId.get(rumorId) ?? "requested";
    const replyToId = (message.replyToId ?? "").trim();
    const fallbackReply = (message.replyToContent ?? "").trim() || null;
    const replied = replyToId ? byRumorId.get(replyToId) : null;
    const isDeleted = isDeletedMessage(message);
    const replyQuoteText = replyToId
      ? formatChatMessagePreviewText({
          content: replied?.content ?? fallbackReply ?? "",
          deleted: replied ? isDeletedMessage(replied) : false,
          direction: replied?.direction ?? null,
          formatDisplayedAmountText,
          t,
        })
      : fallbackReply
        ? formatChatMessagePreviewText({
            content: fallbackReply,
            formatDisplayedAmountText,
            t,
          })
        : null;
    const offererPubkey = (
      parsed.bankPaymentOfferInfo?.offererPublicKey ?? ""
    ).trim();
    const prev = index > 0 ? chatMessages[index - 1]! : null;
    const next =
      index + 1 < chatMessages.length ? chatMessages[index + 1]! : null;
    const startsDay =
      !prev || dayKeyOf(prev.createdAtSec || 0) !== dayKeyOf(createdAtSec);
    const joinsPrev = !startsDay && continuesRun(prev, message);
    const joinsNext = continuesRun(message, next);
    const showTime =
      !parsed.isIdentityChange &&
      (!joinsNext ||
        Math.floor((next?.createdAtSec || 0) / 60) !==
          Math.floor(createdAtSec / 60));
    const isPending =
      message.direction === "out" && (message.status ?? "sent") === "pending";

    return {
      ...parsed,
      bankPaymentOfferPeerNotice: getBankPaymentOfferPeerNotice(
        message,
        parsed.bankPaymentOfferInfo,
        offersById,
      ),
      canActOnPaymentRequest:
        Boolean(parsed.paymentRequestInfo) &&
        message.direction === "in" &&
        !message.isEdited &&
        paymentRequestStatus === "requested",
      canEdit: canEditChatMessage(message),
      canDelete:
        Boolean(rumorId) &&
        !isDeleted &&
        !parsed.isCashuToken &&
        !parsed.paymentRequestInfo &&
        !parsed.bankPaymentOfferInfo &&
        !parsed.declineInfo,
      canReplyOrReact: Boolean(rumorId) && !isDeleted,
      canSettleBankPaymentOffer:
        parsed.bankPaymentOfferInfo?.status === "bank_paid" &&
        ((Boolean(offererPubkey) && offererPubkey === chatOwnPubkeyHex) ||
          message.direction === "out"),
      daySeparatorLabel: startsDay
        ? formatChatDayLabel(createdAtSec * 1000, lang, t)
        : null,
      groupPosition: joinsPrev
        ? joinsNext
          ? "middle"
          : "last"
        : joinsNext
          ? "first"
          : "single",
      isSeen:
        message.direction === "out" &&
        createdAtSec > peerSeenSinceSec &&
        createdAtSec <= peerSeenUpToSec,
      linkPreviewUrl: isDeleted ? null : parsed.linkPreviewUrl,
      message,
      payPaymentRequestDisabled:
        !parsed.paymentRequestInfo ||
        cashuIsBusy ||
        (parsed.paymentRequestInfo.amount ?? 1) > cashuBalanceAfterMelt,
      paymentRequestStatus: parsed.paymentRequestInfo
        ? paymentRequestStatus
        : null,
      reactions: rumorId
        ? reactionChipsFor(reactionsByMessageId.get(rumorId), chatOwnPubkeyHex)
        : NO_REACTIONS,
      replyQuoteText,
      showTime,
      timeText: showTime
        ? `${formatTime(locale, createdAtSec)}${message.isEdited ? ` · ${t("chatEdited")}` : ""}${isPending ? ` · ${t("chatPendingShort")}` : ""}`
        : "",
    };
  });
};
