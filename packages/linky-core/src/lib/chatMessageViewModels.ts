import { isCovered, type SeenWindow } from "./observedReadState";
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
import type {
  ChatReactionChip,
  LocalNostrMessage,
  LocalNostrReaction,
} from "../types/appTypes";
import { aggregateReactions } from "./chatReactions";
import { formatChatMessagePreviewText } from "./chatMessageDisplay";
import { isDeletedMessage } from "./deletedMessage";
import { parseIdentityChangeMessageContent } from "./identityChangeMessage";
import { extractMessageLinks, normalizeMessageLinkMatch } from "./messageLinks";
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

/** An own offer's state as another chat's copy of the same offer shows it. */
export type BankPaymentOfferPeerNotice =
  | "accepted_by_other"
  | "backup_recipient";

interface IndexedBankPaymentOffer {
  contactId: string;
  info: BankPaymentOfferInfo;
  updatedAtSec: number;
}

/**
 * A piece of a message's text: plain text, a link, an npub or a possible
 * Cashu token. Whether a link or token shows as a pill depends on the wallet,
 * so the row decides that.
 */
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

const MESSAGE_NPUB_PATTERN =
  /^(?:nostr:)?npub1[023456789acdefghjklmnpqrstuvwxyz]+(?:@npub\.cash)?$/i;
const INLINE_ENTITY_PATTERN =
  /(?:nostr:)?npub1[023456789acdefghjklmnpqrstuvwxyz]+(?:@npub\.cash)?|cashu[0-9A-Za-z_-]+={0,2}|(?:https?:\/\/|www\.)[^\s<>"']+/gi;

export const parseInlineEntities = (text: string): readonly InlineEntity[] => {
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

export interface ParsedChatMessage {
  bankPaymentOfferInfo: BankPaymentOfferInfo | null;
  declineInfo: ReturnType<typeof parseLinkyPaymentRequestDeclineMessage>;
  /** The row may show a token, so the wallet's token state can change it. */
  hasCashuText: boolean;
  /** The row may show an npub, so the contacts can change it. */
  hasNpubText: boolean;
  isCashuToken: boolean;
  /** An identity change notice, which shows as a separator instead of a bubble. */
  isIdentityChange: boolean;
  /** The whole text is one Cashu token. */
  isStandaloneCashuToken: boolean;
  /** The pieces of the text the row shows: a shared listing's note, otherwise the content. */
  inlineEntities: readonly InlineEntity[];
  /** The link whose preview shows under the message. */
  linkPreviewUrl: string | null;
  paymentRequestInfo: CashuPaymentRequestMessageInfo | null;
  privateImageInfo: ReturnType<typeof parsePrivateImageMessage>;
  sharedListing: SharedListingMessage | null;
}

// Content never changes in place, so a conversation's rows keep their parsed parts across renders.
export const parseChatMessageContent = boundedMemo(
  (content: string): ParsedChatMessage => {
    const isCashuToken = readCashuTokenMessageInfo(content) !== null;
    const bankPaymentOfferInfo = decodeBankPaymentOffer(content);
    const declineInfo = parseLinkyPaymentRequestDeclineMessage(content);
    const paymentRequestInfo = parseCashuPaymentRequestMessage(content);
    const privateImageInfo = parsePrivateImageMessage(content);
    const sharedListing = parseSharedListingMessage(content);
    const isStandaloneCashuToken = isStandaloneCashuTokenMessage(content);
    const shownText = sharedListing?.note ?? content;
    return {
      bankPaymentOfferInfo,
      declineInfo,
      hasCashuText: isCashuToken || /cashu/i.test(content),
      hasNpubText: /npub1/i.test(content),
      inlineEntities: parseInlineEntities(shownText),
      isCashuToken,
      isIdentityChange: parseIdentityChangeMessageContent(content) !== null,
      isStandaloneCashuToken,
      // The Vite app's rule: the first link of a plain message, or of a shared listing's note.
      linkPreviewUrl:
        paymentRequestInfo ||
        bankPaymentOfferInfo ||
        declineInfo ||
        privateImageInfo ||
        isStandaloneCashuToken
          ? null
          : (extractMessageLinks(shownText)[0]?.url ?? null),
      paymentRequestInfo,
      privateImageInfo,
      sharedListing,
    };
  },
  5_000,
);

/** Whether the conversation offers to edit `message`. */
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

export const reactionChipsFor = (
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

/** Where a message sits in its run of messages from one side. */
export type ChatGroupPosition = "single" | "first" | "middle" | "last";

export interface ChatMessageViewModel extends ParsedChatMessage {
  bankPaymentOfferPeerNotice: BankPaymentOfferPeerNotice | null;
  canActOnPaymentRequest: boolean;
  canDelete: boolean;
  canEdit: boolean;
  canReplyOrReact: boolean;
  canSettleBankPaymentOffer: boolean;
  /** The label of the day the message starts; null when it continues the previous message's day. */
  daySeparatorLabel: string | null;
  groupPosition: ChatGroupPosition;
  isSeen: boolean;
  message: LocalNostrMessage;
  payPaymentRequestDisabled: boolean;
  paymentRequestStatus: PaymentRequestStatus | null;
  reactions: readonly ChatReactionChip[];
  replyQuoteText: string | null;
  /** The `id` of the message this one replies to, while the conversation holds it. */
  repliedMessageId: string | null;
  showTime: boolean;
  /** The time with the edited and pending marks; empty when the time does not show. */
  timeText: string;
}

const buildBankPaymentOfferIndex = (
  messages: LocalNostrMessage[],
): Map<string, IndexedBankPaymentOffer[]> => {
  const byOfferId = new Map<string, IndexedBankPaymentOffer[]>();

  for (const message of messages) {
    const info = parseChatMessageContent(message.content).bankPaymentOfferInfo;
    if (!info) continue;

    const indexed = {
      contactId: message.contactId.trim(),
      info,
      updatedAtSec: info.statusUpdatedAtSec || message.createdAtSec || 0,
    };
    const candidates = byOfferId.get(info.offerId);
    if (candidates) candidates.push(indexed);
    else byOfferId.set(info.offerId, [indexed]);
  }

  return byOfferId;
};

const getBankPaymentOfferPeerNotice = (
  message: LocalNostrMessage,
  offerInfo: BankPaymentOfferInfo | null,
  offersById: Map<string, IndexedBankPaymentOffer[]>,
): BankPaymentOfferPeerNotice | null => {
  if (!offerInfo || message.direction !== "out") return null;
  if (
    offerInfo.status === "accepted_by_other" ||
    offerInfo.status === "bank_details_sent" ||
    offerInfo.status === "bank_paid" ||
    offerInfo.status === "canceled" ||
    offerInfo.status === "settled"
  ) {
    return null;
  }

  const contactId = message.contactId.trim();
  const currentUpdatedAtSec =
    offerInfo.statusUpdatedAtSec || message.createdAtSec || 0;
  let otherAccepted = false;
  let otherHasPriority = false;

  for (const candidate of offersById.get(offerInfo.offerId) ?? []) {
    if (!candidate.contactId || candidate.contactId === contactId) continue;

    if (
      candidate.info.status === "bank_details_sent" ||
      candidate.info.status === "bank_paid" ||
      candidate.info.status === "settled"
    ) {
      otherAccepted = true;
      otherHasPriority = true;
      break;
    }

    if (candidate.info.status !== "accepted") continue;
    otherAccepted = true;
    if (
      offerInfo.status === "accepted" &&
      (candidate.updatedAtSec < currentUpdatedAtSec ||
        (candidate.updatedAtSec === currentUpdatedAtSec &&
          candidate.contactId.localeCompare(contactId) < 0))
    ) {
      otherHasPriority = true;
    }
  }

  if (!otherAccepted) return null;
  if (offerInfo.status === "accepted") {
    return otherHasPriority ? "backup_recipient" : null;
  }
  return "accepted_by_other";
};

export interface ChatMessageViewModelInputs {
  bankPaymentOfferMessages: LocalNostrMessage[];
  cashuBalanceAfterMelt: number;
  cashuIsBusy: boolean;
  chatMessages: LocalNostrMessage[];
  chatOwnPubkeyHex: string | null;
  formatDisplayedAmountText: (amount: number) => string;
  /** The UI language, for the day labels and times. */
  lang: string;
  /** Peer's reported seen window; 0 bounds mean no receipt yet. */
  peerSeenSinceSec: number;
  peerSeenUpToSec: number;
  previousSeenWindows?: readonly SeenWindow[] | undefined;
  reactionsByMessageId: ReadonlyMap<string, LocalNostrReaction[]>;
  receivedSatByRequestId: ReceivedSatByRequestId;
  t: Translate;
  /** When set, only build view models for the newest `tailCount` messages while keeping full-thread lookup context. */
  tailCount?: number;
}

const timeFormatters = new Map<string, Intl.DateTimeFormat>();
export const formatChatTime = (locale: string, sec: number): string => {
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
  const date = new Date(sec * 1000);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
};

const groupPositionOf = (
  joinsPrevious: boolean,
  joinsNext: boolean,
): ChatGroupPosition =>
  joinsPrevious
    ? joinsNext
      ? "middle"
      : "last"
    : joinsNext
      ? "first"
      : "single";

// Bank offer rows are rebuilt on every offer change, so equal messages are compared by their fields.
const sameViewModel = (
  a: ChatMessageViewModel,
  b: ChatMessageViewModel,
): boolean =>
  shallowEqual(a, b) ||
  (shallowEqual(a.message, b.message) &&
    shallowEqual({ ...a, message: b.message }, b));

/**
 * `next` with each view model equal to the previous one of its message
 * replaced by that previous one, so memoized rows skip it; `previous`
 * itself when nothing changed.
 */
const shareUnchanged = (
  previous: readonly ChatMessageViewModel[] | undefined,
  next: ChatMessageViewModel[],
): readonly ChatMessageViewModel[] => {
  if (!previous || previous.length === 0) return next;
  const previousById = new Map(
    previous.map((viewModel) => [viewModel.message.id, viewModel]),
  );
  const shared = next.map((viewModel) => {
    const before = previousById.get(viewModel.message.id);
    return before && sameViewModel(before, viewModel) ? before : viewModel;
  });
  return sameItems(previous, shared) ? previous : shared;
};

/**
 * What each row of a conversation shows and allows, oldest first. Given the
 * previous result for the same conversation, every row that shows the same
 * keeps its previous object.
 */
export const buildChatMessageViewModels = (
  inputs: ChatMessageViewModelInputs,
  previous?: readonly ChatMessageViewModel[],
): readonly ChatMessageViewModel[] =>
  shareUnchanged(previous, buildFreshChatMessageViewModels(inputs));

/** Builds one conversation's view models, each call sharing the unchanged rows of the call before. */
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
  previousSeenWindows = [],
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
  for (const message of chatMessages) {
    const rumorId = (message.rumorId ?? "").trim();
    if (rumorId) byRumorId.set(rumorId, message);
  }

  const requestAnswerByRumorId = paymentRequestAnswersByRumorId(
    chatMessages,
    receivedSatByRequestId,
  );

  const offersById = buildBankPaymentOfferIndex(bankPaymentOfferMessages);

  const visibleMessages =
    startIndex > 0 ? chatMessages.slice(startIndex) : chatMessages;

  return visibleMessages.map((message, offset) => {
    const index = startIndex + offset;
    const parsed = parseChatMessageContent(message.content);
    const rumorId = (message.rumorId ?? "").trim();
    const createdAtSec = message.createdAtSec || 0;
    const isSeen =
      message.direction === "out" &&
      ((createdAtSec > peerSeenSinceSec && createdAtSec <= peerSeenUpToSec) ||
        isCovered(previousSeenWindows, createdAtSec));
    const paymentRequestStatus: PaymentRequestStatus =
      requestAnswerByRumorId.get(rumorId) ?? "requested";
    const replyToId = (message.replyToId ?? "").trim();
    const fallbackReplyContent = (message.replyToContent ?? "").trim() || null;
    const repliedMessage = replyToId ? byRumorId.get(replyToId) : null;
    const isDeleted = isDeletedMessage(message);
    const replyQuoteText = replyToId
      ? formatChatMessagePreviewText({
          content: repliedMessage?.content ?? fallbackReplyContent ?? "",
          deleted: repliedMessage ? isDeletedMessage(repliedMessage) : false,
          direction: repliedMessage?.direction ?? null,
          formatDisplayedAmountText,
          t,
        })
      : fallbackReplyContent
        ? formatChatMessagePreviewText({
            content: fallbackReplyContent,
            formatDisplayedAmountText,
            t,
          })
        : null;
    const bankPaymentOfferPeerNotice = getBankPaymentOfferPeerNotice(
      message,
      parsed.bankPaymentOfferInfo,
      offersById,
    );
    const offererPublicKey = (
      parsed.bankPaymentOfferInfo?.offererPublicKey ?? ""
    ).trim();
    const canSettleBankPaymentOffer =
      parsed.bankPaymentOfferInfo?.status === "bank_paid" &&
      ((Boolean(offererPublicKey) && offererPublicKey === chatOwnPubkeyHex) ||
        message.direction === "out");
    const previousMessage = index > 0 ? chatMessages[index - 1]! : null;
    const nextMessage =
      index + 1 < chatMessages.length ? chatMessages[index + 1]! : null;
    const layout = messageLayout(previousMessage, message, nextMessage);
    const showTime = !parsed.isIdentityChange && layout.showTime;
    const isPending =
      message.direction === "out" && (message.status ?? "sent") === "pending";

    return {
      ...parsed,
      bankPaymentOfferPeerNotice,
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
      canSettleBankPaymentOffer,
      daySeparatorLabel: layout.startsDay
        ? formatChatDayLabel(createdAtSec * 1000, lang, t)
        : null,
      groupPosition: layout.groupPosition,
      isSeen,
      linkPreviewUrl: isDeleted ? null : parsed.linkPreviewUrl,
      message,
      payPaymentRequestDisabled:
        !parsed.paymentRequestInfo ||
        cashuIsBusy ||
        // An amountless request still takes at least one sat.
        (parsed.paymentRequestInfo.amount ?? 1) > cashuBalanceAfterMelt,
      paymentRequestStatus: parsed.paymentRequestInfo
        ? paymentRequestStatus
        : null,
      reactions: rumorId
        ? reactionChipsFor(reactionsByMessageId.get(rumorId), chatOwnPubkeyHex)
        : NO_REACTIONS,
      replyQuoteText,
      repliedMessageId: repliedMessage?.id ?? null,
      showTime,
      timeText: showTime
        ? `${formatChatTime(locale, createdAtSec)}${message.isEdited ? ` · ${t("chatEdited")}` : ""}${isPending ? ` · ${t("chatPendingShort")}` : ""}`
        : "",
    };
  });
};

const RUN_GAP_SEC = 5 * 60;

type TimedMessage =
  | Pick<LocalNostrMessage, "direction" | "createdAtSec">
  | { from: string; sentAt: number; renamedTo?: string | null };

const sender = (message: TimedMessage) =>
  "from" in message
    ? message.renamedTo
      ? null
      : message.from
    : message.direction;
const timestamp = (message: TimedMessage) =>
  "sentAt" in message ? message.sentAt : message.createdAtSec || 0;

/** Neighbours are in reading order, even when the list is inverted. */
export function messageLayout(
  previous: TimedMessage | null,
  message: TimedMessage,
  next: TimedMessage | null,
) {
  const at = timestamp(message);
  const day = dayKeyOf(at);
  const startsDay = !previous || dayKeyOf(timestamp(previous)) !== day;
  const joinsPrevious =
    !startsDay &&
    sender(previous) === sender(message) &&
    at - timestamp(previous) < RUN_GAP_SEC;
  const joinsNext =
    !!next &&
    sender(next) === sender(message) &&
    timestamp(next) - at < RUN_GAP_SEC &&
    dayKeyOf(timestamp(next)) === day;
  return {
    startsDay,
    groupPosition: groupPositionOf(joinsPrevious, joinsNext),
    showTime:
      !joinsNext || Math.floor(timestamp(next) / 60) !== Math.floor(at / 60),
  };
}
