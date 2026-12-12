import type * as OT from "@linky-fit/onchain-transfer";
import type { I18nKey, Translate } from "../i18n/index";
import type { Tone } from "../react/wallet/useTransactionHistory";
import type { makeExactAmountText } from "../utils/exactAmountText";
import { normalizeLocale } from "../utils/formatting";
import type { OnchainTransferView } from "./onchainTransfers";
type Dir = OT.OnchainTransferDirection;
type Ph = OT.OnchainTransferPhase;
export const ONCHAIN_TRANSFER_TITLE_KEYS: Record<Dir, I18nKey> = {
  send: "onchainSendTitle",
  receive: "onchainReceiveTitle",
};
export const ONCHAIN_TRANSFER_HISTORY_TITLE_KEYS: Record<Dir, I18nKey> = {
  send: "onchainSendHistoryTitle",
  receive: "onchainReceiveHistoryTitle",
};
export const ONCHAIN_TRANSFER_PHASE_LABEL_KEYS: Record<Ph, I18nKey> = {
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
export const ONCHAIN_TRANSFER_PHASE_TONES: Record<Ph, Tone> = {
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
export const UNSUCCESSFUL_PHASES: ReadonlySet<Ph> = new Set([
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
): number | null => {
  if (t.phase === "denied" || t.phase === "cancelled" || t.phase === "refunded")
    return t.update?.refundAmount ?? t.update?.receivedAmount ?? null;
  if (t.direction === "send") return t.sendAmount;
  return t.anyAmount && t.update?.receivedAmount === undefined
    ? null
    : t.amount;
};
export const formatServiceFeePercent = (bps: number, lang: string): string =>
  new Intl.NumberFormat(normalizeLocale(lang), {
    style: "percent",
    maximumFractionDigits: 2,
  }).format(bps / 10_000);
export type AmountText = Pick<
  ReturnType<typeof makeExactAmountText>,
  "btc" | "exact" | "sats"
> & { readonly display: (amountSat: number) => string };
const END_HINTS = {
  denied: "onchainTransferDeniedHint",
  cancelled: "onchainTransferCancelledHint",
  refunded: "onchainTransferRefundedHint",
} as const;
export const phaseHint = (
  tr: OnchainTransferView,
  sendBusy: boolean,
  t: Translate,
  a: AmountText,
): string | null => {
  const amt = a.display(tr.amount);
  const ph = tr.phase;
  if (ph === "waitingForDetails")
    return t(
      tr.direction === "send"
        ? sendBusy
          ? "onchainSendPayingHint"
          : "onchainSendUnpaidHint"
        : "onchainTransferWaitingForDetailsHint",
    );
  if (ph === "readyToSend") return t("onchainSendReadyHint");
  if (ph === "sent") return t("onchainSendSentHint").replace("{amount}", amt);
  if (ph === "awaitingDeposit")
    return t("onchainReceiveAwaitingDepositHint").replace(
      "{amount}",
      `${a.sats(tr.sendAmount)} (${a.btc(tr.sendAmount)})`,
    );
  if (ph === "depositSeen" || ph === "depositConfirming") return null;
  if (ph === "shortDeposit") {
    const rec = tr.update?.receivedAmount ?? 0;
    return t("onchainReceiveShortDepositHint")
      .replace("{received}", a.exact(rec))
      .replace("{missing}", a.exact(tr.sendAmount - rec))
      .replace("{total}", a.exact(tr.sendAmount));
  }
  if (ph === "waitingForEcash")
    return t("onchainReceiveWaitingForEcashHint").replace("{amount}", amt);
  if (ph === "completed")
    return t(
      tr.direction === "send"
        ? "onchainSendCompletedHint"
        : "onchainReceiveCompletedHint",
    ).replace("{amount}", amt);
  return tr.update?.reason?.trim() || t(END_HINTS[ph]);
};
