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
import type {
  ChatReactionChip,
  LocalNostrMessage,
  LocalNostrReaction,
} from "../types/appTypes";
import { aggregateReactions } from "./chatReactions";
import { formatChatMessagePreviewText } from "./chatMessageDisplay";
import { isDeletedMessage } from "./deletedMessage";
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

/** An own offer's state as another chat's copy of the same offer shows it. */
export type BankPaymentOfferPeerNotice =
  | "accepted_by_other"
  | "backup_recipient";

interface IndexedBankPaymentOffer {
  contactId: string;
  info: BankPaymentOfferInfo;
  updatedAtSec: number;
}

export interface ParsedChatMessage {
  bankPaymentOfferInfo: BankPaymentOfferInfo | null;
  declineInfo: ReturnType<typeof parseLinkyPaymentRequestDeclineMessage>;
  /** The row may show a token, so the wallet's token state can change it. */
  hasCashuText: boolean;
  /** The row may show an npub, so the contacts can change it. */
  hasNpubText: boolean;
  isCashuToken: boolean;
  paymentRequestInfo: CashuPaymentRequestMessageInfo | null;
  privateImageInfo: ReturnType<typeof parsePrivateImageMessage>;
  sharedListing: SharedListingMessage | null;
}

// Content never changes in place, so a conversation's rows keep their parsed parts across renders.
export const parseChatMessageContent = boundedMemo(
  (content: string): ParsedChatMessage => {
    const isCashuToken = readCashuTokenMessageInfo(content) !== null;
    return {
      bankPaymentOfferInfo: decodeBankPaymentOffer(content),
      declineInfo: parseLinkyPaymentRequestDeclineMessage(content),
      hasCashuText: isCashuToken || /cashu/i.test(content),
      hasNpubText: /npub1/i.test(content),
      isCashuToken,
      paymentRequestInfo: parseCashuPaymentRequestMessage(content),
      privateImageInfo: parsePrivateImageMessage(content),
      sharedListing: parseSharedListingMessage(content),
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

export interface ChatMessageViewModel extends ParsedChatMessage {
  bankPaymentOfferPeerNotice: BankPaymentOfferPeerNotice | null;
  canActOnPaymentRequest: boolean;
  canDelete: boolean;
  canEdit: boolean;
  canReplyOrReact: boolean;
  canSettleBankPaymentOffer: boolean;
  isSeen: boolean;
  message: LocalNostrMessage;
  nextMessage: LocalNostrMessage | null;
  payPaymentRequestDisabled: boolean;
  paymentRequestStatus: PaymentRequestStatus | null;
  previousMessage: LocalNostrMessage | null;
  reactions: readonly ChatReactionChip[];
  replyQuoteText: string | null;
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
  /** Peer's reported seen window; 0 bounds mean no receipt yet. */
  peerSeenSinceSec: number;
  peerSeenUpToSec: number;
  reactionsByMessageId: ReadonlyMap<string, LocalNostrReaction[]>;
  receivedSatByRequestId: ReceivedSatByRequestId;
  t: Translate;
  /** When set, only build view models for the newest `tailCount` messages while keeping full-thread lookup context. */
  tailCount?: number;
}

/** What each row of a conversation shows and allows, oldest first. */
export const buildChatMessageViewModels = ({
  bankPaymentOfferMessages,
  cashuBalanceAfterMelt,
  cashuIsBusy,
  chatMessages,
  chatOwnPubkeyHex,
  formatDisplayedAmountText,
  peerSeenSinceSec,
  peerSeenUpToSec,
  reactionsByMessageId,
  receivedSatByRequestId,
  t,
  tailCount,
}: ChatMessageViewModelInputs): ChatMessageViewModel[] => {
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
      createdAtSec > peerSeenSinceSec &&
      createdAtSec <= peerSeenUpToSec;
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
      isSeen,
      message,
      nextMessage:
        index + 1 < chatMessages.length ? chatMessages[index + 1] : null,
      payPaymentRequestDisabled:
        !parsed.paymentRequestInfo ||
        cashuIsBusy ||
        // An amountless request still takes at least one sat.
        (parsed.paymentRequestInfo.amount ?? 1) > cashuBalanceAfterMelt,
      paymentRequestStatus: parsed.paymentRequestInfo
        ? paymentRequestStatus
        : null,
      previousMessage: index > 0 ? chatMessages[index - 1] : null,
      reactions: rumorId
        ? reactionChipsFor(reactionsByMessageId.get(rumorId), chatOwnPubkeyHex)
        : NO_REACTIONS,
      replyQuoteText,
    };
  });
};

const RUN_GAP_SEC = 5 * 60;

/** Whether `next` continues `message`'s run: same sender, same day, a few minutes apart. */
export function continuesRun(
  message: LocalNostrMessage | null,
  next: LocalNostrMessage | null,
): boolean {
  if (!message || !next || message.direction !== next.direction) return false;
  const at = message.createdAtSec || 0;
  const nextAt = next.createdAtSec || 0;
  if (nextAt - at >= RUN_GAP_SEC) return false;
  const aDate = new Date(at * 1000);
  const bDate = new Date(nextAt * 1000);
  return (
    aDate.getDate() === bDate.getDate() &&
    aDate.getMonth() === bDate.getMonth() &&
    aDate.getFullYear() === bDate.getFullYear()
  );
}
