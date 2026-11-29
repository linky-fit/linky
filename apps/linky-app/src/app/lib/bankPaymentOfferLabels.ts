import type { BankOfferStatus } from "@linky-fit/proxy-payment";
import type { Tone } from "@linky-fit/ui";

export {
  formatRemainingTime,
  getBankPaymentOfferStatusLabel,
  getUnmatchedBankPaymentOfferStatus,
} from "@linky-fit/linky-core/lib/bankPaymentOfferLabels";

export const bankPaymentOfferStatusTones: Record<BankOfferStatus, Tone> = {
  accepted: "accent",
  accepted_by_other: "neutral",
  bank_details_sent: "info",
  bank_paid: "accent",
  canceled: "neutral",
  declined: "neutral",
  offered: "warning",
  settled: "accent",
};
