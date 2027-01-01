import type {
  BankOfferId,
  BankOfferStatus,
  Pubkey,
  RumorId,
} from "@linky-fit/linkstr";
import type { BankPaymentOfferInfo } from "./content";
import {
  BANK_PAYMENT_OFFER_PHASE_TTL_SEC,
  hasBankPaymentOfferTimedPhase,
} from "./status";

/** The authenticated state of one offer thread: one offer id with one peer. */
export interface BankPaymentOffer extends BankPaymentOfferInfo {
  /** Send time of the first evidence seen that the peer accepted this thread,
   * kept once later statuses (a cancellation, another winner) replace it. */
  acceptedAtSec: number | null;
  /** Send time of the first evidence seen that the peer received the bank
   * details, kept the same way; the peer was the chosen payer from then on. */
  bankDetailsSentAtSec: number | null;
  wireOfferId: BankOfferId;
  fiatAmount: string;
  amountSat: number;
  /** Local chat representation, never published. */
  content: string;
  /** Send time of the first snapshot seen for this thread. */
  createdAtSec: number;
  offererPublicKey: Pubkey;
  peer: Pubkey;
  snapshotId: RumorId;
}

interface OfferPhase {
  expiresAtSec: number | null;
  status: BankOfferStatus;
  statusUpdatedAtSec: number | null;
}

export const bankPaymentOfferExpiresAtSec = (
  offer: OfferPhase,
  createdAtSec: number,
): number | null => {
  if (!hasBankPaymentOfferTimedPhase(offer.status)) return null;
  if (offer.expiresAtSec && offer.expiresAtSec > 0) return offer.expiresAtSec;

  const phaseStartedAtSec =
    offer.statusUpdatedAtSec && offer.statusUpdatedAtSec > 0
      ? offer.statusUpdatedAtSec
      : createdAtSec;
  if (!Number.isFinite(phaseStartedAtSec) || phaseStartedAtSec <= 0) {
    return null;
  }
  return Math.trunc(phaseStartedAtSec) + BANK_PAYMENT_OFFER_PHASE_TTL_SEC;
};

export const isBankPaymentOfferExpired = (
  offer: OfferPhase,
  createdAtSec: number,
  nowSec: number,
): boolean => {
  const expiresAtSec = bankPaymentOfferExpiresAtSec(offer, createdAtSec);
  return expiresAtSec !== null && nowSec >= expiresAtSec;
};

export const bankPaymentOfferBankPaidAtSec = (
  offer: Pick<
    BankPaymentOfferInfo,
    "bankPaidAtSec" | "status" | "statusUpdatedAtSec"
  >,
): number | null =>
  offer.bankPaidAtSec ??
  (offer.status === "bank_paid" ? offer.statusUpdatedAtSec : null);

export const offerUpdatedAtSec = (offer: BankPaymentOffer): number =>
  offer.statusUpdatedAtSec ?? offer.createdAtSec;

export const bankPaymentOffersOf = (
  offers: readonly BankPaymentOffer[],
  offerId: BankOfferId,
): BankPaymentOffer[] => offers.filter((offer) => offer.offerId === offerId);

export const findBankPaymentOffer = (
  offers: readonly BankPaymentOffer[],
  peer: Pubkey,
  offerId: BankOfferId,
): BankPaymentOffer | null =>
  offers.find((offer) => offer.peer === peer && offer.offerId === offerId) ??
  null;
