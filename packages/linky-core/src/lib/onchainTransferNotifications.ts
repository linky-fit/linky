import type * as LS from "@linky-fit/linksync";
import * as OT from "@linky-fit/onchain-transfer";
import { Schema } from "effect";
import type { RouteWithOptionalId } from "../types/appTypes";
import {
  showVisibleToast,
  type InboxNotificationsContext as Ctx,
} from "./inboxNotifications";
const isDir = Schema.is(OT.OnchainTransferDirection);
export const notifyOnchainTransferUpdate = (
  u: OT.OnchainTransferUpdate,
  tr: Pick<LS.OnchainTransferStoredRow, "amount" | "direction" | "sentAtSec">,
  ctx: Pick<
    Ctx,
    | "formatDisplayedAmountText"
    | "isAppVisible"
    | "maybeShowPwaNotification"
    | "pushToast"
    | "t"
  > & {
    readonly route: RouteWithOptionalId;
    readonly openOnchainTransfer: (id: LS.OnchainTransferId) => void;
  },
): void => {
  if (
    (ctx.route.kind === "onchainTransfer" && ctx.route.id === u.transferId) ||
    !isDir(tr.direction) ||
    tr.amount === null ||
    (u.status === "accepted" &&
      tr.direction === "send" &&
      tr.sentAtSec !== null)
  )
    return;
  const send = tr.direction === "send";
  const fmt = ctx.formatDisplayedAmountText;
  const text =
    u.status === "accepted"
      ? ctx
          .t(
            send
              ? "onchainSendReadyNotification"
              : "onchainReceiveReadyNotification",
          )
          .replace("{total}", fmt(u.sendAmount))
          .replace("{amount}", fmt(tr.amount))
      : u.status === "completed" && send
        ? ctx
            .t("onchainSendCompletedNotification")
            .replace("{amount}", fmt(tr.amount))
        : u.status === "denied"
          ? ctx.t("onchainTransferDeniedNotification")
          : u.status === "refunded"
            ? ctx.t("onchainTransferRefundedNotification")
            : null;
  if (!text) return;
  showVisibleToast(ctx, text, {
    onClick: () => ctx.openOnchainTransfer(u.transferId),
  });
  void ctx.maybeShowPwaNotification(
    ctx.t("appTitle"),
    text,
    `onchain_${u.transferId}`,
  );
};
