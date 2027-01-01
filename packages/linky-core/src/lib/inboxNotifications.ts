import { isFeatureEnabled } from "../platform/features";
import { readOnlyBankPaymentOfferLabel } from "./bankPaymentOfferLabels";
import type { PaymentNoticeReceived } from "@linky-fit/linkstr";
import { encodeNpub, parsePubkey } from "@linky-fit/linkstr";
import type { PushToastOptions } from "../state/shell/toasts";
import { formatShortNpub } from "../utils/formatting";
import {
  isTerminalBankPaymentOfferStatus,
  type BankPaymentOffer,
} from "@linky-fit/proxy-payment";
import { extractCashuTokenFromText } from "./tokenText";
import { formatChatMessagePreviewText } from "./chatMessageDisplay";
import {
  isOpenBankPaymentOffer,
  isOpenChatForContact,
} from "./inboxNotificationRoute";
import type { LocalNostrMessage, RouteWithOptionalId } from "../types/appTypes";
import type { InsertedChatMessage } from "./chatInbox";
import { trimString } from "../utils/validation";
import type { Translate } from "../i18n/index";
import { documentIsVisible } from "../utils/browserState";

const PAYMENT_NOTICE_MATCH_WINDOW_SECONDS = 120;

export interface InboxContact {
  id: string;
  name: string | null;
  npub: string | null;
}

export interface InboxNotificationsContext {
  findContact: (pubkey: string) => InboxContact | null;
  formatDisplayedAmountText: (amountSat: number) => string;
  maybeShowPwaNotification: (
    title: string,
    body: string,
    tag?: string,
  ) => Promise<void>;
  messages: readonly LocalNostrMessage[];
  onOpenInboxMessageToast: (params: {
    contactId: string;
    messageId?: string;
  }) => void;
  pushToast: (message: string, options?: PushToastOptions) => void;
  route: RouteWithOptionalId;
  t: Translate;
  /** Whether the app is in view; omitted, the document's visibility decides. */
  isAppVisible?: (() => boolean) | undefined;
}

const senderLabel = (
  ctx: InboxNotificationsContext,
  peerPubkey: string,
): string => {
  const contact = ctx.findContact(peerPubkey);
  const parsedPubkey = parsePubkey(peerPubkey);
  return (
    contact?.name ??
    formatShortNpub(
      contact?.npub ?? (parsedPubkey ? encodeNpub(parsedPubkey) : peerPubkey),
    ) ??
    ctx.t("unknownContactTitle")
  );
};

const notificationTitle = (
  ctx: InboxNotificationsContext,
  peerPubkey: string,
): string => {
  const contact = ctx.findContact(peerPubkey);
  return (
    contact?.name ??
    (contact ? ctx.t("appTitle") : ctx.t("unknownContactTitle"))
  );
};

/** A toast only while the app is in view; a hidden app gets the PWA notification instead. */
export const showVisibleToast = (
  ctx: Pick<InboxNotificationsContext, "pushToast" | "isAppVisible">,
  message: string,
  options?: PushToastOptions,
): void => {
  try {
    const visible = ctx.isAppVisible ? ctx.isAppVisible() : documentIsVisible();
    if (visible) {
      if (options) ctx.pushToast(message, options);
      else ctx.pushToast(message);
    }
  } catch {
    // No document in non-browser environments.
  }
};

export const notifyInsertedChatMessage = (
  inserted: InsertedChatMessage,
  ctx: InboxNotificationsContext,
): void => {
  if (extractCashuTokenFromText(inserted.content) !== null) return;
  if (isOpenChatForContact(ctx.route, inserted.contactId)) return;

  const formattedPreview = formatChatMessagePreviewText({
    content: inserted.content,
    direction: "in",
    formatDisplayedAmountText: ctx.formatDisplayedAmountText,
    t: ctx.t,
  });
  const preview =
    formattedPreview.length > 80
      ? `${formattedPreview.slice(0, 80)}…`
      : formattedPreview;
  showVisibleToast(
    ctx,
    ctx
      .t("chatIncomingMessageToast")
      .replace("{name}", senderLabel(ctx, inserted.peerPubkey))
      .replace("{message}", preview),
    {
      onClick: () =>
        ctx.onOpenInboxMessageToast({
          contactId: inserted.contactId,
          ...(inserted.messageId ? { messageId: inserted.messageId } : {}),
        }),
    },
  );
  void ctx.maybeShowPwaNotification(
    notificationTitle(ctx, inserted.peerPubkey),
    formattedPreview,
    `msg_${inserted.peerPubkey}`,
  );
};

const hasStoredIncomingCashuToken = (
  ctx: InboxNotificationsContext,
  contactId: string,
  createdAtSec: number,
): boolean =>
  ctx.messages.some(
    (message) =>
      trimString(message.contactId) === contactId &&
      trimString(message.direction) === "in" &&
      Number.isFinite(message.createdAtSec) &&
      Math.abs(message.createdAtSec - createdAtSec) <=
        PAYMENT_NOTICE_MATCH_WINDOW_SECONDS &&
      extractCashuTokenFromText(message.content) !== null,
  );

export const handlePaymentNoticeReceived = (
  event: PaymentNoticeReceived,
  contactId: string,
  delivery: "backfill" | "live",
  ctx: InboxNotificationsContext,
): void => {
  if (hasStoredIncomingCashuToken(ctx, contactId, event.sentAt)) return;
  if (delivery !== "live") return;

  const paymentNoticeText =
    event.context === "bank_payment_offer"
      ? ctx.t("notificationReceivedBankPaymentReimbursement")
      : ctx.t("notificationReceivedMoney");
  const isActiveChat = isOpenChatForContact(ctx.route, contactId);
  const isActiveOffer =
    !!event.offerId &&
    isOpenBankPaymentOffer(ctx.route, `${event.from}:${event.offerId}`);
  if (!isActiveChat && !isActiveOffer) {
    showVisibleToast(
      ctx,
      ctx
        .t("chatIncomingMessageToast")
        .replace("{name}", senderLabel(ctx, event.from))
        .replace("{message}", paymentNoticeText),
    );
  }
  void ctx.maybeShowPwaNotification(
    notificationTitle(ctx, event.from),
    paymentNoticeText,
    event.noticeId,
  );
};

interface BankOfferSnapshotScope {
  contactId: string;
  delivery: "backfill" | "live";
  isOutgoing: boolean;
  isSelfAuthored: boolean;
  peerPubkey: string;
}

/** Interruptions for an accepted snapshot; state was already applied. */
export const notifyBankOfferSnapshot = (
  offer: BankPaymentOffer,
  scope: BankOfferSnapshotScope,
  ctx: InboxNotificationsContext,
): void => {
  if (scope.delivery !== "live") return;

  const activeChat = isOpenChatForContact(ctx.route, scope.contactId);
  const activeOffer = isOpenBankPaymentOffer(ctx.route, offer.offerId);
  const notifyOffer = (notificationText: string): void => {
    const label = senderLabel(ctx, scope.peerPubkey);
    showVisibleToast(
      ctx,
      ctx
        .t("chatIncomingMessageToast")
        .replace("{name}", label)
        .replace("{message}", notificationText),
      {
        onClick: () =>
          ctx.onOpenInboxMessageToast({ contactId: scope.contactId }),
      },
    );
    void ctx.maybeShowPwaNotification(
      label,
      notificationText,
      offer.snapshotId,
    );
  };
  if (!isFeatureEnabled("proxyPayments")) {
    if (!scope.isSelfAuthored && !activeChat)
      notifyOffer(
        readOnlyBankPaymentOfferLabel(offer, !scope.isOutgoing, ctx.t),
      );
    return;
  }
  if (isTerminalBankPaymentOfferStatus(offer.status)) {
    if (
      offer.status === "canceled" &&
      offer.bankPaidAtSec &&
      scope.isOutgoing &&
      !scope.isSelfAuthored
    ) {
      notifyOffer(
        ctx.t("bankPaymentOfferStatusBankPaid") +
          " · " +
          ctx.t("bankPaymentOfferStatusCanceled"),
      );
    }
    if (
      offer.status === "accepted_by_other" &&
      !scope.isOutgoing &&
      !scope.isSelfAuthored &&
      !activeChat &&
      !activeOffer
    ) {
      notifyOffer(ctx.t("bankPaymentOfferAcceptedByOther"));
    }
    if (
      offer.status === "declined" &&
      scope.isOutgoing &&
      !scope.isSelfAuthored &&
      !activeChat &&
      !activeOffer
    ) {
      notifyOffer(ctx.t("bankPaymentOfferDeclinedNotification"));
    }
    return;
  }

  if (scope.isSelfAuthored) return;
  const label = readOnlyBankPaymentOfferLabel(offer, !scope.isOutgoing, ctx.t);
  if (!activeChat && !activeOffer) {
    showVisibleToast(
      ctx,
      ctx
        .t("chatIncomingMessageToast")
        .replace("{name}", senderLabel(ctx, scope.peerPubkey))
        .replace("{message}", label),
    );
  }
  void ctx.maybeShowPwaNotification(
    notificationTitle(ctx, scope.peerPubkey),
    label,
    offer.snapshotId,
  );
};
