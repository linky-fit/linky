import { Context, Effect, Layer, Result, Schema } from "effect";
import { nowSeconds } from "../internal/time";
import { makeWrapSendContext, sendToPeer } from "../internal/wrapSend";
import { encodeBankOfferRumor, decodeBankOfferRumor } from "./codec";
import { shouldPushBankOfferStatus, type BankOfferDraft } from "./domain";
import { BankOfferReceipt } from "./events";

export class InvalidBankOffer extends Schema.TaggedError<InvalidBankOffer>()(
  "InvalidBankOffer",
  {},
) {}

export class BankOffers extends Context.Service<BankOffers>()(
  "linkstr/BankOffers",
  {
    make: Effect.gen(function* () {
      const context = yield* makeWrapSendContext;
      const send = (draft: BankOfferDraft) =>
        Effect.gen(function* () {
          const sentAt = draft.sentAt ?? (yield* nowSeconds);
          const author = context.identity.pubkey;
          const rumor = encodeBankOfferRumor(draft, author, sentAt);
          const decoded = decodeBankOfferRumor(rumor, author);
          if (
            Result.isFailure(decoded) ||
            decoded.success._tag !== "OwnBankOfferSnapshotConfirmed"
          ) {
            return yield* new InvalidBankOffer();
          }
          const snapshot = decoded.success;
          return yield* sendToPeer(
            context,
            "bankOffers.send",
            { ...draft, sentAt },
            {
              encode: () => rumor,
              pushMark:
                draft.pushMark ?? shouldPushBankOfferStatus(draft.status),
              order:
                draft.status === "offered" ||
                draft.status === "accepted" ||
                draft.status === "bank_details_sent"
                  ? "selfFirst"
                  : "recipientFirst",
              receipt: (outcome) =>
                new BankOfferReceipt({ ...outcome, snapshot }),
            },
          );
        });
      return { send };
    }),
  },
) {
  static readonly layer = Layer.effect(this, this.make);
}
