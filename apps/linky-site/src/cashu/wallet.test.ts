import {
  isRetryablePaymentAmountFailure,
  MintUrl,
  PaymentFailed,
  QuoteId,
} from "@linky-fit/linkshu";
import { expect, it } from "vitest";
import { describeMeltFailure } from "./wallet";

const paymentFailed = (detail: string | null) =>
  new PaymentFailed({
    mint: MintUrl.make("https://mint.example"),
    quoteId: QuoteId.make("quote"),
    detail,
  });

it("lets the lower-amount retry match only the mint's melt input shortage", () => {
  expect(
    isRetryablePaymentAmountFailure(
      describeMeltFailure(paymentFailed("not enough inputs provided for melt")),
    ),
  ).toBe(true);
  expect(
    isRetryablePaymentAmountFailure(describeMeltFailure(paymentFailed(null))),
  ).toBe(false);
});
