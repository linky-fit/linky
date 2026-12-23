import {
  CANCELLED_BY_USER_REASON,
  type OnchainTransferDirection,
  type OnchainTransferPhase,
} from "@linky-fit/onchain-transfer";
import { expect, it } from "vitest";
import { en } from "../i18n/en";
import {
  onchainTransferUpdateFixture,
  onchainTransferViewFixture,
} from "../testing/onchainTransfers";
import { phaseHint } from "./onchainTransferLabels";

const amount = (sat: number) => `${sat} sat`;
const hintOf = (
  phase: OnchainTransferPhase,
  reason?: string,
  direction: OnchainTransferDirection = "receive",
) => {
  const transfer = onchainTransferViewFixture({ direction, phase });
  return phaseHint(
    {
      ...transfer,
      update: onchainTransferUpdateFixture(
        transfer.id,
        reason === undefined ? {} : { reason },
      ),
    },
    false,
    (key) => en[key],
    { btc: amount, display: amount, exact: amount, sats: amount },
  );
};

it("tells the user in their language that they cancelled", () => {
  expect(hintOf("cancelled", CANCELLED_BY_USER_REASON)).toBe(
    en.onchainTransferCancelledHint,
  );
});

it.each([
  ["denied", en.onchainTransferDeniedHint],
  ["cancelled", en.onchainTransferCancelledHint],
  ["refunded", en.onchainTransferRefundedHint],
] as const)(
  "explains a %s transfer beside the operator's note",
  (phase, hint) => {
    expect(hintOf(phase)).toBe(hint);
    expect(hintOf(phase, "Costs $& more.")).toBe(
      `${hint} Note from support: Costs $& more.`,
    );
  },
);

it("claims nothing about the payment of a denied send", () => {
  expect(hintOf("denied", undefined, "send")).toBe(en.onchainSendDeniedHint);
});
