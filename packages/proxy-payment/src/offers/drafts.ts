import {
  BankOfferDraft,
  ClientId,
  isOffererBankPaymentOfferStatus,
  isUnixSeconds,
  type BankOfferId,
  type BankOfferStatus,
  type Pubkey,
} from "@linky-fit/linkstr";
import {
  tryParseBankPayment,
  isBankPaymentOfferCurrency,
  type BankPaymentOfferCurrency,
} from "../bankQr/bankPayment";
import {
  isBankPaymentOfferExpired,
  offerUpdatedAtSec,
  type BankPaymentOffer,
} from "./offer";
import {
  BANK_PAYMENT_OFFER_PHASE_TTL_SEC,
  isWholeOfferTerminalStatus,
} from "./status";

export const bankPaymentTerms = (payload: string) => {
  const fields = tryParseBankPayment(payload)?.fields;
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
  next: BankOfferStatus,
  nowSec: number,
) => {
  const { status } = offer;
  if (next === "bank_paid")
    return (
      status === "bank_details_sent" ||
      (status === "canceled" &&
        offer.bankDetailsSentAtSec !== null &&
        offer.bankPaidAtSec === null)
    );
  if (isWholeOfferTerminalStatus(status)) return false;
  if (isWholeOfferTerminalStatus(next)) return true;
  if (next === "accepted_by_other")
    return status === "offered" || status === "accepted";
  if (isBankPaymentOfferExpired(offer, offer.createdAtSec, nowSec))
    return false;
  if (next === "bank_details_sent")
    return status === "accepted" || status === "bank_details_sent";
  return status === "offered";
};

export const bankPaymentOfferResponseDraft = (
  offer: BankPaymentOffer,
  nextStatus: BankOfferStatus,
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
  const sentAt = Math.max(nowSec, offerUpdatedAtSec(offer));
  if (!isUnixSeconds(sentAt)) return null;
  const details = nextStatus === "bank_details_sent";
  const timed = details || nextStatus === "offered";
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
    offerId: offer.offerId,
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
