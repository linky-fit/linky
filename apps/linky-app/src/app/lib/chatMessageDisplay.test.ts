import {
  Listing,
  ListingAmount,
  ListingCurrency,
  Pubkey,
  SharedListing,
  sharedListingMessageText,
} from "@linky-fit/linkstr";
import { encode } from "cbor-x";
import { getPublicKey } from "nostr-tools";
import { describe, expect, it } from "vitest";
import { createLinkyBankPaymentOfferEvent } from "@linky-fit/linky-core/testing/bankPaymentOfferEvent";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { encodeBase64Url } from "@linky-fit/linky-core/utils/base64";
import {
  chatMessagePlainText,
  formatChatMessagePreviewText,
} from "./chatMessageDisplay";

const translatePreview = (key: string): string => {
  switch (key) {
    case "bankPaymentOfferPreviewIncoming":
      return "Poptává proxy platbu za {amount}";
    case "bankPaymentOfferPreviewOutgoing":
      return "Poptáváte proxy platbu za {amount}";
    case "bankPaymentOfferPreviewCanceled":
      return "Zrušená proxy platba";
    default:
      return key;
  }
};

const createOfferContent = (
  status: "canceled" | "offered" | "settled",
  bankPaidAtSec: number | null = null,
): string =>
  createLinkyBankPaymentOfferEvent({
    amountText: "123 Kč",
    bankPaidAtSec,
    clientId: `client-${status}`,
    createdAt: 1_700_000_000,
    recipientPublicKey: getPublicKey(createSecretKey(2)),
    senderPublicKey: getPublicKey(createSecretKey(1)),
    status,
  }).content;

describe("formatChatMessagePreviewText", () => {
  it.each([
    [21, "in", "paymentRequestPreviewIncoming 21 sat"],
    [21, "out", "paymentRequestPreviewOutgoing 21 sat"],
    [null, "in", "paymentRequestPreviewIncomingAnyAmount {amount}"],
    [null, "out", "paymentRequestPreviewOutgoingAnyAmount {amount}"],
  ] as const)(
    "previews a request for %s sat sent %s as %s",
    (amount, direction, preview) => {
      const content = `creqA${encodeBase64Url(
        encode({ ...(amount === null ? {} : { a: amount }), u: "sat" }),
      )}`;
      expect(
        formatChatMessagePreviewText({
          content,
          direction,
          formatDisplayedAmountText: (sat) => `${sat} sat`,
          t: (key) => `${key} {amount}`,
        }),
      ).toBe(preview);
    },
  );

  it("shows an incoming proxy offer as a readable conversation preview", () => {
    expect(
      formatChatMessagePreviewText({
        content: createOfferContent("offered"),
        direction: "in",
        formatDisplayedAmountText: (amount) => `${amount} sat`,
        t: translatePreview,
      }),
    ).toBe("Poptává proxy platbu za 123 Kč");
  });

  it("shows a canceled offer without its raw payload", () => {
    expect(
      formatChatMessagePreviewText({
        content: createOfferContent("canceled"),
        direction: "in",
        formatDisplayedAmountText: (amount) => `${amount} sat`,
        t: translatePreview,
      }),
    ).toBe("Zrušená proxy platba");
  });

  it("previews a settled offer this peer did not pay as taken by someone else", () => {
    const preview = (bankPaidAtSec: number | null) =>
      formatChatMessagePreviewText({
        content: createOfferContent("settled", bankPaidAtSec),
        direction: "out",
        formatDisplayedAmountText: (amount) => `${amount} sat`,
        t: translatePreview,
      });
    expect(preview(null)).toBe(
      "bankPaymentOfferTitle: bankPaymentOfferStatusAcceptedByOther",
    );
    expect(preview(1_700_000_050)).toBe(
      "bankPaymentOfferTitle: bankPaymentOfferStatusSettled",
    );
  });
});

describe("a shared listing", () => {
  const shared = new SharedListing({
    author: Pubkey.make(getPublicKey(createSecretKey(1))),
    listing: new Listing({
      id: "eggs",
      side: "offer",
      title: "Garden eggs",
      amount: ListingAmount.make("90"),
      currency: ListingCurrency.make("CZK"),
      unit: "per 10",
    }),
  });
  const preview = (content: string) =>
    formatChatMessagePreviewText({
      content,
      formatDisplayedAmountText: (sat) => `${sat} sat`,
      t: (key) => `${key} {title}`,
    });

  it("previews as the note, without the lines for older clients", () => {
    const content = sharedListingMessageText(shared, "Still there?");
    expect(preview(content)).toBe("Still there?");
    expect(chatMessagePlainText(content)).toBe("Still there?");
  });

  it("previews as its title when sent without a note", () => {
    const content = sharedListingMessageText(shared, "");
    expect(preview(content)).toBe("chatListingMessage Garden eggs");
    expect(chatMessagePlainText(content)).toBe("Garden eggs");
  });

  it("leaves other text as it is", () => {
    expect(chatMessagePlainText("Hello")).toBe("Hello");
  });
});
