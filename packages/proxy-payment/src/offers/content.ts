import {
  BankOfferId,
  BankOfferStatus,
  Pubkey,
  RumorId,
} from "@linky-fit/linkstr";
import { Option, Schema } from "effect";
import {
  getBankPaymentOfferCurrency,
  isBankPaymentOfferCurrency,
  type BankPaymentOfferCurrency,
} from "../bankQr/bankPayment";
import {
  asNonEmptyString,
  isPositiveFiniteNumber,
  NonBlankString,
} from "../internal/schema";

/** One decoded offer snapshot; the content JSON of an offer message. */
export interface BankPaymentOfferInfo {
  amountSat: number | null;
  amountText: string;
  bankPaidAtSec: number | null;
  bankPaidId?: RumorId | null;
  /** The bank transfer's currency: from the snapshot, else the bank QR once it
   * arrives; `null` for an offer from a build that sent neither. */
  currency: BankPaymentOfferCurrency | null;
  expiresAtSec: number | null;

  initiatedAtSec: number | null;
  offerId: BankOfferId;
  offererPublicKey: Pubkey | null;
  spdPayload: string | null;
  status: BankOfferStatus;
  statusUpdatedAtSec: number | null;
}

const OfferContent = Schema.Struct({
  amountSat: Schema.optional(Schema.Unknown),
  amountText: NonBlankString,
  bankPaidAtSec: Schema.optional(Schema.Unknown),
  bankPaidId: Schema.optional(Schema.NullOr(RumorId)),
  currency: Schema.optional(Schema.Unknown),
  expiresAtSec: Schema.optional(Schema.Unknown),

  initiatedAtSec: Schema.optional(Schema.Unknown),
  offerId: BankOfferId,
  offererPublicKey: Schema.optional(Schema.Unknown),
  spdPayload: Schema.optional(Schema.Unknown),
  status: BankOfferStatus,
  statusUpdatedAtSec: Schema.optional(Schema.Unknown),
  type: Schema.Literal("linky.bank_payment_offer"),
});
const decodeOfferContent = Schema.decodeUnknownOption(
  Schema.fromJsonString(OfferContent),
);

const readPositiveSeconds = (value: unknown): number | null =>
  isPositiveFiniteNumber(value) ? Math.trunc(value) : null;

const readPubkey = (value: unknown): Pubkey | null =>
  Option.getOrNull(Schema.decodeUnknownOption(Pubkey)(value));

/** The supported currency code `value` names, else `null`. */
export const readBankPaymentOfferCurrency = (
  value: unknown,
): BankPaymentOfferCurrency | null => {
  const code = asNonEmptyString(value)?.toUpperCase() ?? "";
  return isBankPaymentOfferCurrency(code) ? code : null;
};

export const decodeBankPaymentOffer = (
  content: string,
): BankPaymentOfferInfo | null => {
  // Chat text runs through here too; only a JSON object can be an offer.
  if (!content.trimStart().startsWith("{")) return null;
  const message = Option.getOrNull(decodeOfferContent(content));
  if (!message) return null;

  const amountText = message.amountText.trim();
  const spdPayload = asNonEmptyString(message.spdPayload);
  return {
    amountSat: isPositiveFiniteNumber(message.amountSat)
      ? Math.round(message.amountSat)
      : null,
    amountText,
    bankPaidAtSec: readPositiveSeconds(message.bankPaidAtSec),
    bankPaidId: message.bankPaidId ?? null,
    currency:
      readBankPaymentOfferCurrency(message.currency) ??
      (spdPayload === null ? null : getBankPaymentOfferCurrency(spdPayload)),
    expiresAtSec: readPositiveSeconds(message.expiresAtSec),

    initiatedAtSec: readPositiveSeconds(message.initiatedAtSec),
    offerId: message.offerId,
    offererPublicKey: readPubkey(message.offererPublicKey),
    spdPayload,
    status: message.status,
    statusUpdatedAtSec: readPositiveSeconds(message.statusUpdatedAtSec),
  };
};
