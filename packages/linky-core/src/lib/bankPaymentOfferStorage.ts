import { BankOfferId, Pubkey } from "@linky-fit/linkstr";
import type { BankPaymentOfferStaggerRecord as StaggerRec } from "@linky-fit/proxy-payment";
import { Schema } from "effect";
import { NonBlankString, PositiveFiniteNumber } from "../utils/schema";
export const BANK_PAYMENT_OFFER_DETAILS_LOCK_KEY_PREFIX =
  "linky.bank_payment_offer_details_lock.v1";
export const BANK_PAYMENT_OFFER_STAGGER_LOCK_KEY_PREFIX =
  "linky.bank_payment_offer_stagger_lock.v1";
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
export const isLiveSpdRecord = (
  r: BankPaymentOfferSpdRecord,
  nowSec: number,
): boolean => r.createdAtSec <= nowSec && nowSec - r.createdAtSec < 3600;
type OwnerKey = { offerId: BankOfferId; ownerPubkey: string };
export interface BankPaymentOfferStorage {
  readonly canLockAcrossTabs: () => boolean;
  readonly withLeaseLock: <T>(a: {
    key: string;
    timeoutMs: number;
    fn: () => Promise<T>;
  }) => Promise<T>;
  readonly rememberBankPaymentOfferSpdPayload: (
    a: OwnerKey & { singleTabRiskAccepted?: boolean; spdPayload: string },
  ) => Promise<void>;
  readonly readBankPaymentOfferSpdRecord: (
    a: OwnerKey,
  ) => Promise<BankPaymentOfferSpdRecord | null>;
  readonly readBankPaymentOfferIdsForSpdPayload: (a: {
    ownerPubkey: string;
    spdPayload: string;
  }) => Promise<BankOfferId[]>;
  readonly reserveBankPaymentOfferBankDetails: (
    a: OwnerKey & { peer: Pubkey },
  ) => Promise<boolean>;
  readonly markBankPaymentOfferBankDetailsDelivered: (a: {
    offerId: BankOfferId;
    peer: Pubkey;
  }) => Promise<void>;
  readonly forgetBankPaymentOfferSpdPayloads: (
    ids: readonly BankOfferId[],
  ) => Promise<void>;
  readonly readBankPaymentOfferStaggerRecords: (pk: Pubkey) => StaggerRec[];
  readonly rememberBankPaymentOfferStaggerQueue: (r: StaggerRec) => void;
  readonly forgetBankPaymentOfferStaggerQueue: (id: BankOfferId) => void;
  readonly removeBankPaymentOfferStaggerRecipients: (
    id: BankOfferId,
    peers: readonly Pubkey[],
  ) => void;
  readonly isBankPaymentOfferMinimized: (
    chatId: string,
    offerId: string,
  ) => boolean;
  readonly setBankPaymentOfferMinimized: (
    chatId: string,
    offerId: string,
    min: boolean,
  ) => void;
}
