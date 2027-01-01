import { Schema } from "effect";
import { ClientId, Pubkey, RumorId, UnixSeconds } from "../domain/primitives";
import { WrapDelivery } from "../domain/delivery";
import { bankOfferTerms } from "./domain";

// Offers are multi-party, so authorship and role are independent axes: the
// class split carries who authored the wrap, `offerer` carries the role.
const snapshotFields = {
  snapshotId: RumorId,
  ...bankOfferTerms,
  offerer: Pubkey,
  expiresAtSec: Schema.NullOr(UnixSeconds),
  spdPayload: Schema.NullOr(Schema.String),
  sentAt: UnixSeconds,
};

export class BankOfferSnapshotReceived extends Schema.TaggedClass<BankOfferSnapshotReceived>()(
  "BankOfferSnapshotReceived",
  {
    from: Pubkey,
    ...snapshotFields,
  },
) {}

/**
 * My own snapshot observed on a relay — the echo of the self copy, or a
 * publish from another device. `to` is the counterparty whose conversation
 * the snapshot belongs to.
 */
export class OwnBankOfferSnapshotConfirmed extends Schema.TaggedClass<OwnBankOfferSnapshotConfirmed>()(
  "OwnBankOfferSnapshotConfirmed",
  {
    to: Pubkey,
    ...snapshotFields,
  },
) {}

export const BankOfferInboxEvent = Schema.Union([
  BankOfferSnapshotReceived,
  OwnBankOfferSnapshotConfirmed,
]);
export type BankOfferInboxEvent = typeof BankOfferInboxEvent.Type;

export class BankOfferReceipt extends Schema.TaggedClass<BankOfferReceipt>()(
  "BankOfferReceipt",
  {
    snapshot: OwnBankOfferSnapshotConfirmed,
    rumorId: RumorId,
    clientId: ClientId,
    sentAt: UnixSeconds,
    selfCopy: WrapDelivery,
    recipientCopy: WrapDelivery,
  },
) {}
