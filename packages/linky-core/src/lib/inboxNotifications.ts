import {
  encodeNpub,
  parsePubkey,
  type PaymentNoticeReceived,
} from "@linky-fit/linkstr";
import {
  isTerminalBankPaymentOfferStatus,
  type BankPaymentOffer,
} from "@linky-fit/proxy-payment";
import type { Translate } from "../i18n/index";
import type { PushToastOptions } from "../state/shell/toasts";
import type { LocalNostrMessage, RouteWithOptionalId } from "../types/appTypes";
import { documentIsVisible } from "../utils/browserState";
import { formatShortNpub } from "../utils/formatting";
import { trimString } from "../utils/validation";
import type { InsertedChatMessage } from "./chatInbox";
import { formatChatMessagePreviewText } from "./chatMessageDisplay";
import { extractCashuTokenFromText } from "./tokenText";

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
  isAppVisible?: (() => boolean) | undefined;
}

const isOpenChat = (route: RouteWithOptionalId, contactId: string): boolean =>
  route.kind === "chat" && Boolean(contactId) && (route.id ?? "") === contactId;

const isOpenOffer = (route: RouteWithOptionalId, offerId: string): boolean =>
  route.kind === "bankPaymentOffer" &&
  Boolean(offerId) &&
  (route.offerId ?? "") === offerId;

const senderLabel = (
  ctx: InboxNotificationsContext,
  pubkey: string,
): string => {
  const c = ctx.findContact(pubkey);
  const parsed = parsePubkey(pubkey);
  return (
    c?.name ??
    formatShortNpub(c?.npub ?? (parsed ? encodeNpub(parsed) : pubkey)) ??
    ctx.t("unknownContactTitle")
  );
};

const notifTitle = (ctx: InboxNotificationsContext, pubkey: string): string => {
  const c = ctx.findContact(pubkey);
  return c?.name ?? (c ? ctx.t("appTitle") : ctx.t("unknownContactTitle"));
};

export const showVisibleToast = (
  ctx: Pick<InboxNotificationsContext, "pushToast" | "isAppVisible">,
  message: string,
  options?: PushToastOptions,
): void => {
  try {
    if (ctx.isAppVisible ? ctx.isAppVisible() : documentIsVisible()) {
      if (options) ctx.pushToast(message, options);
      else ctx.pushToast(message);
    }
  } catch {
    // Non-browser environment.
  }
};

const toastMsg = (ctx: InboxNotificationsContext, name: string, msg: string) =>
  ctx
    .t("chatIncomingMessageToast")
    .replace("{name}", name)
    .replace("{message}", msg);

export const notifyInsertedChatMessage = (
  inserted: InsertedChatMessage,
  ctx: InboxNotificationsContext,
): void => {
  if (
    extractCashuTokenFromText(inserted.content) !== null ||
    isOpenChat(ctx.route, inserted.contactId)
  )
    return;
  const formatted = formatChatMessagePreviewText({
    content: inserted.content,
    direction: "in",
    formatDisplayedAmountText: ctx.formatDisplayedAmountText,
    t: ctx.t,
  });
  const preview =
    formatted.length > 80 ? `${formatted.slice(0, 80)}…` : formatted;
  showVisibleToast(
    ctx,
    toastMsg(ctx, senderLabel(ctx, inserted.peerPubkey), preview),
    {
      onClick: () =>
        ctx.onOpenInboxMessageToast({
          contactId: inserted.contactId,
          ...(inserted.messageId ? { messageId: inserted.messageId } : {}),
        }),
    },
  );
  void ctx.maybeShowPwaNotification(
    notifTitle(ctx, inserted.peerPubkey),
    formatted,
    `msg_${inserted.peerPubkey}`,
  );
};

export const handlePaymentNoticeReceived = (
  event: PaymentNoticeReceived,
  contactId: string,
  delivery: "backfill" | "live",
  ctx: InboxNotificationsContext,
): void => {
  if (
    delivery !== "live" ||
    ctx.messages.some(
      (m) =>
        trimString(m.contactId) === contactId &&
        trimString(m.direction) === "in" &&
        Number.isFinite(m.createdAtSec) &&
        Math.abs(m.createdAtSec - event.sentAt) <= 120 &&
        extractCashuTokenFromText(m.content) !== null,
    )
  )
    return;
  const text = ctx.t(
    event.context === "bank_payment_offer"
      ? "notificationReceivedBankPaymentReimbursement"
      : "notificationReceivedMoney",
  );
  if (
    !isOpenChat(ctx.route, contactId) &&
    !isOpenOffer(ctx.route, event.offerId ?? "")
  )
    showVisibleToast(ctx, toastMsg(ctx, senderLabel(ctx, event.from), text));
  void ctx.maybeShowPwaNotification(
    notifTitle(ctx, event.from),
    text,
    event.noticeId,
  );
};

export const notifyBankOfferSnapshot = (
  offer: BankPaymentOffer,
  scope: {
    contactId: string;
    delivery: "backfill" | "live";
    isOutgoing: boolean;
    isSelfAuthored: boolean;
    peerPubkey: string;
  },
  ctx: InboxNotificationsContext,
): void => {
  if (scope.delivery !== "live" || scope.isSelfAuthored) return;
  const inactive =
    !isOpenChat(ctx.route, scope.contactId) &&
    !isOpenOffer(ctx.route, offer.offerId);
  if (isTerminalBankPaymentOfferStatus(offer.status)) {
    const key =
      inactive && offer.status === "accepted_by_other" && !scope.isOutgoing
        ? "bankPaymentOfferAcceptedByOther"
        : inactive && offer.status === "declined" && scope.isOutgoing
          ? "bankPaymentOfferDeclinedNotification"
          : null;
    if (!key) return;
    const label = senderLabel(ctx, scope.peerPubkey);
    const text = ctx.t(key);
    showVisibleToast(ctx, toastMsg(ctx, label, text), {
      onClick: () =>
        ctx.onOpenInboxMessageToast({ contactId: scope.contactId }),
    });
    void ctx.maybeShowPwaNotification(label, text, offer.snapshotId);
    return;
  }
  if (inactive)
    showVisibleToast(
      ctx,
      toastMsg(ctx, senderLabel(ctx, scope.peerPubkey), offer.text),
    );
  void ctx.maybeShowPwaNotification(
    notifTitle(ctx, scope.peerPubkey),
    offer.text,
    offer.snapshotId,
  );
};
