import {
  encodeNpub,
  Listing,
  ListingAmount,
  ListingCurrency,
  SharedListing,
  sharedListingMessageText,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { expect, it } from "vitest";
import { en } from "../i18n/en";
import { textMessagePreview } from "./chatMessageDisplay";

it("words an npub in a shared listing's title", () => {
  const { pubkey } = makeIdentity();
  const message = sharedListingMessageText(
    new SharedListing({
      author: pubkey,
      listing: new Listing({
        id: "eggs",
        side: "offer",
        title: `Eggs from ${encodeNpub(pubkey)}`,
        amount: ListingAmount.make("90"),
        currency: ListingCurrency.make("CZK"),
        unit: "piece",
      }),
    }),
    "",
  );
  expect(
    textMessagePreview(
      message,
      (key) => en[key],
      () => "Ben",
    ),
  ).toBe(en.chatListingMessage.replace("{title}", "Eggs from Ben"));
});
