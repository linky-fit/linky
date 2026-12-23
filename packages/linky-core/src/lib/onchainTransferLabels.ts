import {
  CANCELLED_BY_USER_REASON,
  type OnchainTransferDirection,
  type OnchainTransferPhase,
} from "@linky-fit/onchain-transfer";
import type { Tone } from "../react/wallet/useTransactionHistory";
import type { I18nKey, Translate } from "../i18n/index";
import type { makeExactAmountText } from "../utils/exactAmountText";
import { normalizeLocale } from "../utils/formatting";
import type { OnchainTransferView } from "./onchainTransfers";

/** What the user starts: "Send to on-chain wallet", "Receive from on-chain wallet". */
export const ONCHAIN_TRANSFER_TITLE_KEYS: Record<
  OnchainTransferDirection,
  I18nKey
> = {
  send: "onchainSendTitle",
  receive: "onchainReceiveTitle",
};

/** A transfer's title in the payment history, short so it fits a phone; its phase shows beside it. */
export const ONCHAIN_TRANSFER_HISTORY_TITLE_KEYS: Record<
  OnchainTransferDirection,
  I18nKey
> = {
  send: "onchainSendHistoryTitle",
  receive: "onchainReceiveHistoryTitle",
};

/**
 * The sats the payment history shows for a transfer: the agreed debit or
 * credit unless it ended otherwise, then what came back or arrived; null when
 * that is not known, as for an ending before any money moved or a receive of
 * any amount before its deposit.
 */
export const onchainTransferHistoryAmount = (
  transfer: Pick<
    OnchainTransferView,
    "amount" | "anyAmount" | "direction" | "phase" | "sendAmount" | "update"
  >,
): number | null => {
  switch (transfer.phase) {
    case "denied":
    case "cancelled":
    case "refunded":
      return (
        transfer.update?.refundAmount ?? transfer.update?.receivedAmount ?? null
      );
    default:
      if (transfer.direction === "send") return transfer.sendAmount;
      return transfer.anyAmount && transfer.update?.receivedAmount === undefined
        ? null
        : transfer.amount;
  }
};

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

/** Warning marks the phases that wait for the user. */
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

/** A fee in basis points as a percentage, 100 being 1 %. */
export const formatServiceFeePercent = (
  feeBasisPoints: number,
  lang: string,
): string =>
  new Intl.NumberFormat(normalizeLocale(lang), {
    style: "percent",
    maximumFractionDigits: 2,
  }).format(feeBasisPoints / 10_000);

/** On-chain amounts the user moves themselves in sats, everything else in the display currency. */
export type AmountText = Pick<
  ReturnType<typeof makeExactAmountText>,
  "btc" | "exact" | "sats"
> & {
  readonly display: (amountSat: number) => string;
};

/** What the phase means for the user, if the label alone does not say; an ending adds the reason the operator gave. */
export const phaseHint = (
  transfer: OnchainTransferView,
  sendBusy: boolean,
  t: Translate,
  { btc, display, exact, sats }: AmountText,
): string | null => {
  const amount = display(transfer.amount);
  const reason = transfer.update?.reason?.trim() || null;
  const ending = (key: I18nKey) =>
    reason === null || reason === CANCELLED_BY_USER_REASON
      ? t(key)
      : `${t(key)} ${t("onchainTransferSupportNote").replace("{reason}", () => reason)}`;
  switch (transfer.phase) {
    case "waitingForDetails":
      return transfer.direction === "send"
        ? t(sendBusy ? "onchainSendPayingHint" : "onchainSendUnpaidHint")
        : t("onchainTransferWaitingForDetailsHint");
    case "readyToSend":
      return t("onchainSendReadyHint");
    case "sent":
      return t("onchainSendSentHint").replace("{amount}", amount);
    case "awaitingDeposit":
      return t("onchainReceiveAwaitingDepositHint").replace(
        "{amount}",
        `${sats(transfer.sendAmount)} (${btc(transfer.sendAmount)})`,
      );
    // The deposit is being processed; what that takes was told before the address.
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
      // A send can be denied after its payment went out.
      return ending(
        transfer.direction === "send"
          ? "onchainSendDeniedHint"
          : "onchainTransferDeniedHint",
      );
    case "cancelled":
      return ending("onchainTransferCancelledHint");
    case "refunded":
      return ending("onchainTransferRefundedHint");
  }
};

/** Phases in which the money did not move as agreed, so the agreed amounts are only the original terms. */
export const UNSUCCESSFUL_PHASES: ReadonlySet<OnchainTransferView["phase"]> =
  new Set(["denied", "cancelled", "refunded", "shortDeposit"]);
