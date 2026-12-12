import type {
  OnchainTransferId,
  OnchainTransferStoredRow,
} from "@linky-fit/linksync";
import {
  OnchainTransferDirection,
  type OnchainTransferUpdate,
} from "@linky-fit/onchain-transfer";
import { Schema } from "effect";
import type { RouteWithOptionalId } from "../types/appTypes";
import {
  showVisibleToast,
  type InboxNotificationsContext,
} from "./inboxNotifications";

const isDirection = Schema.is(OnchainTransferDirection);

export const notifyOnchainTransferUpdate = (
  update: OnchainTransferUpdate,
  transfer: Pick<
    OnchainTransferStoredRow,
    "amount" | "direction" | "sentAtSec"
  >,
  ctx: Pick<
    InboxNotificationsContext,
    | "formatDisplayedAmountText"
    | "isAppVisible"
    | "maybeShowPwaNotification"
    | "pushToast"
    | "t"
  > & {
    readonly route: RouteWithOptionalId;
    readonly openOnchainTransfer: (id: OnchainTransferId) => void;
  },
): void => {
  if (
    (ctx.route.kind === "onchainTransfer" &&
      ctx.route.id === update.transferId) ||
    !isDirection(transfer.direction) ||
    transfer.amount === null ||
    (update.status === "accepted" &&
      transfer.direction === "send" &&
      transfer.sentAtSec !== null)
  )
    return;
  const send = transfer.direction === "send";
  const fmt = ctx.formatDisplayedAmountText;
  const text =
    update.status === "accepted"
      ? ctx
          .t(
            send
              ? "onchainSendReadyNotification"
              : "onchainReceiveReadyNotification",
          )
          .replace("{total}", fmt(update.sendAmount))
          .replace("{amount}", fmt(transfer.amount))
      : update.status === "completed" && send
        ? ctx
            .t("onchainSendCompletedNotification")
            .replace("{amount}", fmt(transfer.amount))
        : update.status === "denied"
          ? ctx.t("onchainTransferDeniedNotification")
          : update.status === "refunded"
            ? ctx.t("onchainTransferRefundedNotification")
            : null;
  if (text === null) return;
  showVisibleToast(ctx, text, {
    onClick: () => ctx.openOnchainTransfer(update.transferId),
  });
  void ctx.maybeShowPwaNotification(
    ctx.t("appTitle"),
    text,
    `onchain_${update.transferId}`,
  );
};
