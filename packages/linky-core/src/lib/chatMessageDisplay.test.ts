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
import { buildCashuToken } from "../testing/cashuToken";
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

it.each([
  "creqAuQACYWEVYXVjdXNk",
  "creqAo2FhGGRhdWNzYXRhZGN+fn4/Pz8=",
  "creqApWF0gaNhdGVub3N0cmFh+/8/8=",
])("words the payment request %s", (request) => {
  expect(
    textMessagePreview(
      `Pay ${request} please`,
      (key) => en[key],
      () => "Payment request",
    ),
  ).toBe("Pay Payment request please");
});

it("words a token in standard Base64", () => {
  const payload = atob(
    buildCashuToken({ memo: "x" })
      .slice(6)
      .replaceAll("-", "+")
      .replaceAll("_", "/"),
  );
  const standard = `cashuA${btoa(payload.replace('"x"', '"~~~???>>>"'))}`;
  expect(standard).toMatch(/[+/]/);
  expect(
    textMessagePreview(
      `Thanks ${standard}`,
      (key) => en[key],
      () => "21 sat",
    ),
  ).toBe("Thanks 21 sat");
});
