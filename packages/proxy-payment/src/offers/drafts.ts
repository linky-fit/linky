import {
  BankOfferDraft,
  ClientId,
  isOffererBankPaymentOfferStatus,
  isTimedBankOfferStep,
  isUnixSeconds,
  type BankOfferId,
  type BankOfferStep,
  type Pubkey,
} from "@linky-fit/linkstr";
import {
  tryParseBankPayment,
  isBankPaymentOfferCurrency,
  type BankPaymentOfferCurrency,
} from "../bankQr/bankPayment";
import { isBankPaymentOfferExpired, type BankPaymentOffer } from "./offer";
import {
  BANK_PAYMENT_OFFER_PHASE_TTL_SEC,
  hasBankPaymentOfferTimedPhase,
  isWholeOfferTerminalStatus,
} from "./status";

export const bankPaymentTerms = (payload: string) => {
  const fields = tryParseBankPayment(payload, "offer")?.fields;
  const currency = fields?.["CC"]?.toUpperCase();
  const amount = fields?.["AM"];
  if (
    !currency ||
    !isBankPaymentOfferCurrency(currency) ||
    !amount ||
    !/^\d+(\.\d{1,2})?$/.test(amount)
  )
    return null;
  const [whole = "", fraction = ""] = amount.split(".");
  const fiatAmount =
    whole.replace(/^0+(?=\d)/, "") + "." + fraction.padEnd(2, "0");
  if (fiatAmount === "0.00" || fiatAmount.length > 18) return null;
  return { currency, fiatAmount };
};

export const newBankPaymentOfferClientId = (): ClientId =>
  ClientId.make(crypto.randomUUID());

export const bankPaymentOfferedDraft = (args: {
  amountSat: number;
  fiatAmount: string;
  currency: BankPaymentOfferCurrency;
  expiresAtSec?: number;
  offerId: BankOfferId;
  offerer: Pubkey;
  to: Pubkey;
  nowSec: number;
}): BankOfferDraft | null => {
  const expires =
    args.expiresAtSec ?? args.nowSec + BANK_PAYMENT_OFFER_PHASE_TTL_SEC;
  if (
    args.to === args.offerer ||
    !isUnixSeconds(expires) ||
    expires <= args.nowSec ||
    !isUnixSeconds(args.nowSec)
  )
    return null;
  return new BankOfferDraft({
    to: args.to,
    offerId: args.offerId,
    status: "offered",
    amountSat: args.amountSat,
    fiatAmount: args.fiatAmount,
    currency: args.currency,
    expiresAtSec: expires,
    sentAt: args.nowSec,
    clientId: newBankPaymentOfferClientId(),
  });
};

export interface BankPaymentOfferResponseOptions {
  expiresAtSec?: number;
  spdPayload?: string;
  withPush?: boolean;
}

const maySend = (
  offer: BankPaymentOffer,
  next: BankOfferStep,
  nowSec: number,
) => {
  const { status } = offer;
  if (next === "bank_paid")
    return (
      !!offer.spdPayload &&
      (status === "bank_details_sent" ||
        (status === "canceled" &&
          offer.bankDetailsSentAtSec !== null &&
          offer.bankPaidAtSec === null))
    );
  if (isWholeOfferTerminalStatus(status)) return false;
  if (next === "canceled" || next === "settled") return true;
  if (next === "accepted_by_other")
    return status === "offered" || status === "accepted";
  if (isBankPaymentOfferExpired(offer, offer.createdAtSec, nowSec))
    return false;
  if (next === "bank_details_sent")
    return status === "accepted" || status === "bank_details_sent";
  if (next === "extended") return hasBankPaymentOfferTimedPhase(status);
  // Repeating the invitation extends it, also for a payer who accepted.
  if (next === "offered") return status === "offered" || status === "accepted";
  return status === "offered";
};

export const bankPaymentOfferResponseDraft = (
  offer: BankPaymentOffer,
  nextStatus: BankOfferStep,
  me: Pubkey,
  nowSec: number,
  options: BankPaymentOfferResponseOptions = {},
): BankOfferDraft | null => {
  if (
    offer.peer === me ||
    !offer.currency ||
    isOffererBankPaymentOfferStatus(nextStatus) !==
      (offer.offererPublicKey === me) ||
    !maySend(offer, nextStatus, nowSec)
  )
    return null;
  const sentAt = nowSec;
  if (!isUnixSeconds(sentAt)) return null;
  const details = nextStatus === "bank_details_sent";
  const timed = isTimedBankOfferStep(nextStatus);
  const expires =
    options.expiresAtSec ??
    (offer.status === nextStatus
      ? offer.expiresAtSec
      : sentAt + BANK_PAYMENT_OFFER_PHASE_TTL_SEC);
  if (timed && (!isUnixSeconds(expires) || expires <= sentAt)) return null;
  const payload = offer.spdPayload ?? options.spdPayload?.trim();
  if (details) {
    const terms = payload ? bankPaymentTerms(payload) : null;
    if (
      terms?.fiatAmount !== offer.fiatAmount ||
      terms.currency !== offer.currency
    )
      return null;
  }
  return new BankOfferDraft({
    to: offer.peer,
    offerId: offer.wireOfferId,
    status: nextStatus,
    amountSat: offer.amountSat,
    currency: offer.currency,
    fiatAmount: offer.fiatAmount,
    sentAt,
    clientId: newBankPaymentOfferClientId(),
    ...(timed && isUnixSeconds(expires) ? { expiresAtSec: expires } : {}),
    ...(details && payload ? { spdPayload: payload } : {}),
    ...(options.withPush === undefined ? {} : { pushMark: options.withPush }),
  });
};
