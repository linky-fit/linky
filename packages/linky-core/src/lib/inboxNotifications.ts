import * as LSTR from "@linky-fit/linkstr";
import * as PP from "@linky-fit/proxy-payment";
import type { Translate } from "../i18n/index";
import type { PushToastOptions } from "../state/shell/toasts";
import type {
  LocalNostrMessage,
  RouteWithOptionalId as Route,
} from "../types/appTypes";
import { documentIsVisible } from "../utils/browserState";
import { formatShortNpub } from "../utils/formatting";
import { trimString as tr } from "../utils/validation";
import type { InsertedChatMessage } from "./chatInbox";
import { formatChatMessagePreviewText as fmtPrev } from "./chatMessageDisplay";
import { extractCashuTokenFromText as hasTok } from "./tokenText";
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
  onOpenInboxMessageToast: (p: {
    contactId: string;
    messageId?: string;
  }) => void;
  pushToast: (message: string, options?: PushToastOptions) => void;
  route: Route;
  t: Translate;
  isAppVisible?: (() => boolean) | undefined;
}
type Ctx = InboxNotificationsContext;
const openChat = (r: Route, id: string) =>
  r.kind === "chat" && Boolean(id) && (r.id ?? "") === id;
const openOffer = (r: Route, id: string) =>
  r.kind === "bankPaymentOffer" && Boolean(id) && (r.offerId ?? "") === id;
const sender = (ctx: Ctx, pk: string) => {
  const c = ctx.findContact(pk);
  const p = LSTR.parsePubkey(pk);
  return (
    c?.name ??
    formatShortNpub(c?.npub ?? (p ? LSTR.encodeNpub(p) : pk)) ??
    ctx.t("unknownContactTitle")
  );
};
const title = (ctx: Ctx, pk: string) => {
  const c = ctx.findContact(pk);
  return c?.name ?? (c ? ctx.t("appTitle") : ctx.t("unknownContactTitle"));
};
const toast = (ctx: Ctx, name: string, msg: string) =>
  ctx
    .t("chatIncomingMessageToast")
    .replace("{name}", name)
    .replace("{message}", msg);
export const showVisibleToast = (
  ctx: Pick<Ctx, "pushToast" | "isAppVisible">,
  msg: string,
  opts?: PushToastOptions,
): void => {
  try {
    if (ctx.isAppVisible ? ctx.isAppVisible() : documentIsVisible()) {
      if (opts) ctx.pushToast(msg, opts);
      else ctx.pushToast(msg);
    }
  } catch {
    // Non-browser environment.
  }
};
export const notifyInsertedChatMessage = (
  ins: InsertedChatMessage,
  ctx: Ctx,
): void => {
  if (hasTok(ins.content) !== null || openChat(ctx.route, ins.contactId))
    return;
  const fmt = fmtPrev({
    content: ins.content,
    direction: "in",
    formatDisplayedAmountText: ctx.formatDisplayedAmountText,
    t: ctx.t,
  });
  const prev = fmt.length > 80 ? `${fmt.slice(0, 80)}…` : fmt;
  showVisibleToast(ctx, toast(ctx, sender(ctx, ins.peerPubkey), prev), {
    onClick: () =>
      ctx.onOpenInboxMessageToast({
        contactId: ins.contactId,
        ...(ins.messageId ? { messageId: ins.messageId } : {}),
      }),
  });
  void ctx.maybeShowPwaNotification(
    title(ctx, ins.peerPubkey),
    fmt,
    `msg_${ins.peerPubkey}`,
  );
};
export const handlePaymentNoticeReceived = (
  ev: LSTR.PaymentNoticeReceived,
  cid: string,
  delivery: "backfill" | "live",
  ctx: Ctx,
): void => {
  const dup = ctx.messages.some(
    (m) =>
      tr(m.contactId) === cid &&
      tr(m.direction) === "in" &&
      Number.isFinite(m.createdAtSec) &&
      Math.abs(m.createdAtSec - ev.sentAt) <= 120 &&
      hasTok(m.content) !== null,
  );
  if (delivery !== "live" || dup) return;
  const txt = ctx.t(
    ev.context === "bank_payment_offer"
      ? "notificationReceivedBankPaymentReimbursement"
      : "notificationReceivedMoney",
  );
  if (!openChat(ctx.route, cid) && !openOffer(ctx.route, ev.offerId ?? ""))
    showVisibleToast(ctx, toast(ctx, sender(ctx, ev.from), txt));
  void ctx.maybeShowPwaNotification(title(ctx, ev.from), txt, ev.noticeId);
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
): void => {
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
    showVisibleToast(ctx, toast(ctx, lbl, txt), {
      onClick: () => ctx.onOpenInboxMessageToast({ contactId: sc.contactId }),
    });
    void ctx.maybeShowPwaNotification(lbl, txt, offer.snapshotId);
    return;
  }
  if (idle)
    showVisibleToast(ctx, toast(ctx, sender(ctx, sc.peerPubkey), offer.text));
  void ctx.maybeShowPwaNotification(
    title(ctx, sc.peerPubkey),
    offer.text,
    offer.snapshotId,
  );
};
