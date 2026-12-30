import { Schema } from "effect";
import { ClientId, Pubkey, UnixSeconds } from "../domain/primitives";

export const BankOfferId = Schema.String.check(
  Schema.isPattern(/^(?:[0-9a-f]{64}:)?[a-zA-Z0-9._~-]{1,128}$/),
).pipe(Schema.brand("BankOfferId"));
export type BankOfferId = typeof BankOfferId.Type;

export const BankOfferStatus = Schema.Literals([
  "offered",
  "accepted",
  "accepted_by_other",
  "bank_details_sent",
  "bank_paid",
  "canceled",
  "declined",
  "settled",
]);
export type BankOfferStatus = typeof BankOfferStatus.Type;

export const isOffererBankPaymentOfferStatus = (status: BankOfferStatus) =>
  status !== "accepted" && status !== "declined" && status !== "bank_paid";

export const bankOfferTerms = {
  offerId: BankOfferId.check(Schema.isPattern(/^[a-zA-Z0-9._~-]{1,128}$/)),
  status: BankOfferStatus,
  amountSat: Schema.Int.check(Schema.isGreaterThan(0)),
  fiatAmount: Schema.String.check(
    Schema.isPattern(/^(?!0\.00$)(0|[1-9]\d{0,14})\.\d{2}$/),
  ),
  currency: Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/)),
};

export class BankOfferDraft extends Schema.Class<BankOfferDraft>(
  "BankOfferDraft",
)({
  ...bankOfferTerms,
  to: Pubkey,
  expiresAtSec: Schema.optional(UnixSeconds),
  spdPayload: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty())),
  pushMark: Schema.optional(Schema.Boolean),
  clientId: Schema.optional(ClientId),
  sentAt: Schema.optional(UnixSeconds),
}) {}

export const shouldPushBankOfferStatus = (status: BankOfferStatus): boolean =>
  status !== "canceled" && status !== "settled";
