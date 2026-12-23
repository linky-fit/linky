import {
  Amount,
  InsufficientFunds,
  MintUrl,
  NonNegativeAmount,
} from "@linky-fit/linkshu";
import { expect, it } from "vitest";
import { describeTaggedCashuError } from "./cashuStoredError";

it.each([
  { required: 103, text: "Insufficient funds (need 103, have 100)" },
  { required: 100, text: "Insufficient funds" },
])(
  "names the shortage of $required only when the balance shows one",
  ({ required, text }) => {
    expect(
      describeTaggedCashuError(
        new InsufficientFunds({
          mint: MintUrl.make("https://mint.example"),
          required: Amount.make(required),
          available: NonNegativeAmount.make(100),
        }),
      ),
    ).toBe(text);
  },
);
