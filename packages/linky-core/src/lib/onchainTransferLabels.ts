import type {
  OnchainTransferDirection,
  OnchainTransferPhase,
} from "@linky-fit/onchain-transfer";
import type { Tone } from "../react/wallet/useTransactionHistory";
import type { I18nKey, Translate } from "../i18n/index";
import type { makeExactAmountText } from "../utils/exactAmountText";
import { normalizeLocale } from "../utils/formatting";
import type { OnchainTransferView } from "./onchainTransfers";

export const ONCHAIN_TRANSFER_TITLE_KEYS: Record<
  OnchainTransferDirection,
  I18nKey
> = { send: "onchainSendTitle", receive: "onchainReceiveTitle" };

export const ONCHAIN_TRANSFER_HISTORY_TITLE_KEYS: Record<
  OnchainTransferDirection,
  I18nKey
> = { send: "onchainSendHistoryTitle", receive: "onchainReceiveHistoryTitle" };

export const ONCHAIN_TRANSFER_PHASE_LABEL_KEYS: Record<
  OnchainTransferPhase,
  I18nKey
> = {
  waitingForDetails: "onchainTransferPhaseWaitingForDetails",
  readyToSend: "onchainTransferPhaseReadyToSend",
  sent: "onchainTransferPhaseSent",
  awaitingDeposit: "onchainTransferPhaseAwaitingDeposit",
  depositSeen: "onchainTransferPhaseDepositSeen",
  depositConfirming: "onchainTransferPhaseDepositConfirming",
  shortDeposit: "onchainTransferPhaseShortDeposit",
  waitingForEcash: "onchainTransferPhaseWaitingForEcash",
  completed: "onchainTransferPhaseCompleted",
  denied: "onchainTransferPhaseDenied",
  cancelled: "onchainTransferPhaseCancelled",
  refunded: "onchainTransferPhaseRefunded",
};

export const ONCHAIN_TRANSFER_PHASE_TONES: Record<OnchainTransferPhase, Tone> =
  {
    waitingForDetails: "info",
    readyToSend: "warning",
    sent: "info",
    awaitingDeposit: "warning",
    depositSeen: "info",
    depositConfirming: "info",
    shortDeposit: "danger",
    waitingForEcash: "info",
    completed: "accent",
    denied: "danger",
    cancelled: "neutral",
    refunded: "neutral",
  };

export const UNSUCCESSFUL_PHASES: ReadonlySet<OnchainTransferPhase> = new Set([
  "denied",
  "cancelled",
  "refunded",
  "shortDeposit",
]);

export const onchainTransferHistoryAmount = (
  t: Pick<
    OnchainTransferView,
    "amount" | "anyAmount" | "direction" | "phase" | "sendAmount" | "update"
  >,
): number | null =>
  t.phase === "denied" || t.phase === "cancelled" || t.phase === "refunded"
    ? (t.update?.refundAmount ?? t.update?.receivedAmount ?? null)
    : t.direction === "send"
      ? t.sendAmount
      : t.anyAmount && t.update?.receivedAmount === undefined
        ? null
        : t.amount;

export const formatServiceFeePercent = (
  feeBasisPoints: number,
  lang: string,
): string =>
  new Intl.NumberFormat(normalizeLocale(lang), {
    style: "percent",
    maximumFractionDigits: 2,
  }).format(feeBasisPoints / 10_000);

export type AmountText = Pick<
  ReturnType<typeof makeExactAmountText>,
  "btc" | "exact" | "sats"
> & { readonly display: (amountSat: number) => string };

export const phaseHint = (
  transfer: OnchainTransferView,
  sendBusy: boolean,
  t: Translate,
  { btc, display, exact, sats }: AmountText,
): string | null => {
  const amount = display(transfer.amount);
  const reason = transfer.update?.reason?.trim() || null;
  switch (transfer.phase) {
    case "waitingForDetails":
      return t(
        transfer.direction === "send"
          ? sendBusy
            ? "onchainSendPayingHint"
            : "onchainSendUnpaidHint"
          : "onchainTransferWaitingForDetailsHint",
      );
    case "readyToSend":
      return t("onchainSendReadyHint");
    case "sent":
      return t("onchainSendSentHint").replace("{amount}", amount);
    case "awaitingDeposit":
      return t("onchainReceiveAwaitingDepositHint").replace(
        "{amount}",
        `${sats(transfer.sendAmount)} (${btc(transfer.sendAmount)})`,
      );
    case "depositSeen":
    case "depositConfirming":
      return null;
    case "shortDeposit": {
      const received = transfer.update?.receivedAmount ?? 0;
      return t("onchainReceiveShortDepositHint")
        .replace("{received}", exact(received))
        .replace("{missing}", exact(transfer.sendAmount - received))
        .replace("{total}", exact(transfer.sendAmount));
    }
    case "waitingForEcash":
      return t("onchainReceiveWaitingForEcashHint").replace("{amount}", amount);
    case "completed":
      return t(
        transfer.direction === "send"
          ? "onchainSendCompletedHint"
          : "onchainReceiveCompletedHint",
      ).replace("{amount}", amount);
    case "denied":
      return reason ?? t("onchainTransferDeniedHint");
    case "cancelled":
      return reason ?? t("onchainTransferCancelledHint");
    case "refunded":
      return reason ?? t("onchainTransferRefundedHint");
  }
};
