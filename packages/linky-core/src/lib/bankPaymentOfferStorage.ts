import { BankOfferId, Pubkey } from "@linky-fit/linkstr";
import type { BankPaymentOfferStaggerRecord } from "@linky-fit/proxy-payment";
import { Schema } from "effect";
import { NonBlankString, PositiveFiniteNumber } from "../utils/schema";

export const BANK_PAYMENT_OFFER_DETAILS_LOCK_KEY_PREFIX =
  "linky.bank_payment_offer_details_lock.v1";
export const BANK_PAYMENT_OFFER_STAGGER_LOCK_KEY_PREFIX =
  "linky.bank_payment_offer_stagger_lock.v1";

// Kept independently of the short-lived QR so recovery never needs the bank details.
export const BankPaymentResolution = Schema.Struct({
  payer: Schema.NullOr(Pubkey),
  status: Schema.Literals(["selected", "pending", "settled", "canceled"]),
});
export type BankPaymentResolution = typeof BankPaymentResolution.Type;

const SPD_MAX_AGE_SEC = 60 * 60;

/**
 * The bank QR of an offer this device created, kept until the auto-responder
 * has handed it to the winning payer, and the payer it is pinned to.
 */
export const BankPaymentOfferSpdRecord = Schema.Struct({
  offerId: BankOfferId,
  createdAtSec: PositiveFiniteNumber,
  ownerPubkey: Schema.String,
  pin: Schema.optional(
    Schema.Struct({ delivered: Schema.Boolean, peer: Pubkey }),
  ),
  singleTabRiskAccepted: Schema.optional(Schema.Literal(true)),
  spdPayload: NonBlankString,
});
export type BankPaymentOfferSpdRecord = typeof BankPaymentOfferSpdRecord.Type;

// A future createdAtSec (backward clock jump) also counts as expired so a
// record can never outlive the intended one-hour window.
export const isLiveSpdRecord = (
  record: BankPaymentOfferSpdRecord,
  nowSec: number,
): boolean =>
  record.createdAtSec <= nowSec &&
  nowSec - record.createdAtSec < SPD_MAX_AGE_SEC;

/**
 * Where the offerer's device keeps what an offer needs after a crash: the bank
 * QR and the payer its details are pinned to, the stagger queue, and which
 * offers the user minimized. Each app implements it over its own storage.
 */
export interface BankPaymentOfferStorage {
  /** Atomic read and optional update. Returning null refuses a transition without writing. */
  readonly resolution: (
    owner: Pubkey,
    id: BankOfferId,
    change?: (
      current: BankPaymentResolution | null,
    ) => BankPaymentResolution | null,
  ) => Promise<BankPaymentResolution | null>;
  /** Whether `reserveBankPaymentOfferBankDetails` excludes every other tab or process. */
  readonly canLockAcrossTabs: () => boolean;
  /** Runs `fn` holding `key`; rejects when another run holds it past `timeoutMs`. */
  readonly withLeaseLock: <T>(args: {
    key: string;
    timeoutMs: number;
    fn: () => Promise<T>;
  }) => Promise<T>;
  readonly rememberBankPaymentOfferSpdPayload: (args: {
    offerId: BankOfferId;
    ownerPubkey: string;
    singleTabRiskAccepted?: boolean;
    spdPayload: string;
  }) => Promise<void>;
  readonly readBankPaymentOfferSpdRecord: (args: {
    offerId: BankOfferId;
    ownerPubkey: string;
  }) => Promise<BankPaymentOfferSpdRecord | null>;
  /** The offers this device created for one bank QR and still keeps the QR of. */
  readonly readBankPaymentOfferIdsForSpdPayload: (args: {
    ownerPubkey: string;
    spdPayload: string;
  }) => Promise<BankOfferId[]>;
  /**
   * Pins the payer who gets an offer's bank details and resolves true once the
   * pin names `peer` and is committed, so nothing is sent before it would
   * survive a crash. A pin is never replaced.
   */
  readonly reserveBankPaymentOfferBankDetails: (args: {
    offerId: BankOfferId;
    ownerPubkey: string;
    peer: Pubkey;
  }) => Promise<boolean>;
  /** Records that a relay accepted the pinned payer's copy of the bank details. */
  readonly markBankPaymentOfferBankDetailsDelivered: (args: {
    offerId: BankOfferId;
    peer: Pubkey;
  }) => Promise<void>;
  readonly forgetBankPaymentOfferSpdPayloads: (
    offerIds: readonly BankOfferId[],
  ) => Promise<void>;
  readonly readBankPaymentOfferStaggerRecords: (
    ownerPubkey: Pubkey,
  ) => BankPaymentOfferStaggerRecord[];
  readonly rememberBankPaymentOfferStaggerQueue: (
    record: BankPaymentOfferStaggerRecord,
  ) => void;
  readonly forgetBankPaymentOfferStaggerQueue: (offerId: BankOfferId) => void;
  readonly removeBankPaymentOfferStaggerRecipients: (
    offerId: BankOfferId,
    peers: readonly Pubkey[],
  ) => void;
  /** The user closed this offer's screen; its chat stops opening it until the app restarts. */
  readonly isBankPaymentOfferMinimized: (
    chatId: string,
    offerId: string,
  ) => boolean;
  readonly setBankPaymentOfferMinimized: (
    chatId: string,
    offerId: string,
    minimized: boolean,
  ) => void;
}
