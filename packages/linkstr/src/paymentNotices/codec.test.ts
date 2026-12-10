import { Result } from "effect";
import { getEventHash } from "nostr-tools";
import { ClientId, UnixSeconds } from "../domain/primitives";
import { makeIdentity } from "../testing";
import { decodePaymentNoticeRumor, encodePaymentNoticeRumor } from "./codec";
import { PaymentNoticeDraft } from "./domain";

const alice = makeIdentity();
const bob = makeIdentity();
const sentAt = UnixSeconds.make(1_754_000_000);
const clientId = ClientId.make("client-1");

describe("payment notice rumor encoding", () => {
  it.each([
    {
      name: "bare",
      draft: new PaymentNoticeDraft({ to: bob.pubkey }),
      trailingTags: [],
    },
    {
      name: "with context and offer id",
      draft: new PaymentNoticeDraft({
        to: bob.pubkey,
        context: "bank_payment_offer",
        offerId: "offer-1",
      }),
      trailingTags: [
        ["context", "bank_payment_offer"],
        ["offer", "offer-1"],
      ],
    },
  ])("encodes the $name shape in exact order", ({ draft, trailingTags }) => {
    const rumor = encodePaymentNoticeRumor(
      draft,
      alice.pubkey,
      sentAt,
      clientId,
    );

    expect(rumor).toEqual(
      expect.objectContaining({
        kind: 24133,
        content: "payment_notice",
        tags: [
          ["p", bob.pubkey],
          ["p", alice.pubkey],
          ["client", clientId],
          ["linky", "payment_notice"],
          ...trailingTags,
        ],
      }),
    );
    expect(rumor.id).toBe(getEventHash(rumor));
  });
});

describe("payment notice rumor decoding", () => {
  const validRumor = encodePaymentNoticeRumor(
    new PaymentNoticeDraft({ to: alice.pubkey }),
    bob.pubkey,
    sentAt,
    clientId,
  );

  it("decodes a valid notice with nullable defaults", () => {
    expect(decodePaymentNoticeRumor(validRumor, alice)).toEqual(
      Result.succeed(
        expect.objectContaining({
          _tag: "PaymentNoticeReceived",
          noticeId: validRumor.id,
          from: bob.pubkey,
          context: null,
          offerId: null,
          sentAt,
        }),
      ),
    );
  });
});
