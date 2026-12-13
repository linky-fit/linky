import type * as PP from "@linky-fit/proxy-payment";
import type { I18nKey, Translate } from "../i18n/index";
export const formatRemainingTime = (sec: number, t: Translate): string =>
  sec <= 0
    ? t("bankPaymentOfferExpired")
    : t("bankPaymentOfferTimeRemainingClock")
        .replace("{minutes}", String(Math.floor(sec / 60)))
        .replace("{seconds}", String(Math.max(0, sec % 60)).padStart(2, "0"));
export const getUnmatchedBankPaymentOfferStatus = (
  i: Pick<PP.BankPaymentOfferInfo, "bankPaidAtSec" | "status">,
): "accepted_by_other" | "canceled" | null =>
  i.status === "accepted_by_other"
    ? "accepted_by_other"
    : i.bankPaidAtSec !== null
      ? null
      : i.status === "canceled"
        ? "canceled"
        : i.status === "settled"
          ? "accepted_by_other"
          : null;
const KEYS: Record<
  Exclude<PP.BankOfferStatus, "bank_details_sent">,
  I18nKey
> = {
  accepted: "bankPaymentOfferStatusAccepted",
  accepted_by_other: "bankPaymentOfferStatusAcceptedByOther",
  bank_paid: "bankPaymentOfferStatusBankPaid",
  canceled: "bankPaymentOfferStatusCanceled",
  declined: "bankPaymentOfferStatusDeclined",
  offered: "bankPaymentOfferStatusOffered",
  settled: "bankPaymentOfferStatusSettled",
};
export const getBankPaymentOfferStatusLabel = (
  st: PP.BankOfferStatus,
  inc: boolean,
  t: Translate,
): string =>
  t(
    st === "bank_details_sent"
      ? inc
        ? "bankPaymentOfferStatusBankDetailsReceived"
        : "bankPaymentOfferStatusBankDetailsSent"
      : KEYS[st],
  );
export const bankPaymentOfferStatusTones: Record<
  PP.BankOfferStatus,
  "accent" | "info" | "neutral" | "warning"
> = {
  accepted: "accent",
  accepted_by_other: "neutral",
  bank_details_sent: "info",
  bank_paid: "accent",
  canceled: "neutral",
  declined: "neutral",
  offered: "warning",
  settled: "accent",
};
