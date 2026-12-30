import {
  BankOfferId,
  BankOfferSnapshotReceived,
  OwnBankOfferSnapshotConfirmed,
  RumorId,
  UnixSeconds,
  type BankOfferInboxEvent,
  type BankOfferStatus,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";

export const me = makeIdentity().pubkey;
export const payer = makeIdentity().pubkey;
export const other = makeIdentity().pubkey;
export const START = UnixSeconds.make(1_800_000_000);

let sequence = 0;
export const nextRumorId = (): RumorId =>
  RumorId.make((++sequence).toString(16).padStart(64, "0"));

type SnapshotFields = Omit<
  ConstructorParameters<typeof BankOfferSnapshotReceived>[0],
  "_tag"
>;

/** A snapshot of `offer-1` offered by `me`; `self` marks my own echoed copy. */
export const snapshot = (
  status: BankOfferStatus,
  self: boolean,
  overrides: Partial<SnapshotFields> = {},
): BankOfferInboxEvent => {
  const fields = {
    snapshotId: nextRumorId(),
    offerId: BankOfferId.make("offer-1"),
    offerer: me,
    status,
    fiatAmount: "500.00",
    amountSat: 1000,
    expiresAtSec:
      status === "offered" || status === "bank_details_sent"
        ? UnixSeconds.make(START + 300)
        : null,
    spdPayload:
      status === "bank_details_sent"
        ? "SPD*1.0*ACC:CZ6508000000192000145399*AM:500*CC:CZK"
        : null,
    currency: "CZK",
    sentAt: START,
    ...overrides,
  };
  return self
    ? new OwnBankOfferSnapshotConfirmed({
        ...fields,
        to: overrides.from ?? payer,
      })
    : new BankOfferSnapshotReceived({
        ...fields,
        from: overrides.from ?? payer,
      });
};
