import { Schema } from "effect";
import { WrapDelivery } from "../domain/delivery";
import { ClientId, Pubkey, RumorId, UnixSeconds } from "../domain/primitives";

/**
 * Read-receipt window cursor: "I have seen your messages in (sinceSec,
 * seenUpToSec]". `sinceSec` cannot precede the sender's receipts-enabled baseline.
 */
export class SeenReceiptDraft extends Schema.Class<SeenReceiptDraft>(
  "SeenReceiptDraft",
)({
  /** Conversation peer whose messages were seen. */
  to: Pubkey,
  sinceSec: UnixSeconds,
  seenUpToSec: UnixSeconds,
  /** Generated when omitted. */
  clientId: Schema.optional(ClientId),
  sentAt: Schema.optional(UnixSeconds),
  /** Publish the self copy only after a relay accepted the peer's, so an own echo proves the peer's copy landed. */
  recipientFirst: Schema.optional(Schema.Boolean),
}) {}

export class SeenReceiptSendReceipt extends Schema.TaggedClass<SeenReceiptSendReceipt>()(
  "SeenReceiptSendReceipt",
  {
    rumorId: RumorId,
    clientId: ClientId,
    sentAt: UnixSeconds,
    selfCopy: WrapDelivery,
    recipientCopy: WrapDelivery,
  },
) {}
