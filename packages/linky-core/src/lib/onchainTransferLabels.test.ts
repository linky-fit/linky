import { describe, expect, it } from "vitest";
import {
  onchainTransferUpdateFixture,
  onchainTransferViewFixture,
} from "../testing/onchainTransfers";
import {
  onchainTransferHistoryAmount,
  phaseHint,
} from "./onchainTransferLabels";

const transfer = onchainTransferViewFixture();
const ended = (
  phase: "denied" | "cancelled" | "refunded",
  update: Parameters<typeof onchainTransferUpdateFixture>[1] | null = null,
) => ({
  ...transfer,
  phase,
  update:
    update === null ? null : onchainTransferUpdateFixture(transfer.id, update),
});

describe("onchainTransferHistoryAmount", () => {
  it("shows the agreed debit of a send and credit of a receive", () => {
    expect(
      onchainTransferHistoryAmount({ ...transfer, phase: "completed" }),
    ).toBe(101_000);
    expect(
      onchainTransferHistoryAmount({
        ...transfer,
        direction: "receive",
        phase: "awaitingDeposit",
      }),
    ).toBe(100_000);
  });

  it("shows what came back or arrived once a transfer ended otherwise", () => {
    expect(
      onchainTransferHistoryAmount(
        ended("refunded", {
          status: "refunded",
          receivedAmount: 50_000,
          refundAmount: 49_000,
        }),
      ),
    ).toBe(49_000);
    expect(
      onchainTransferHistoryAmount(
        ended("refunded", { status: "refunded", receivedAmount: 50_000 }),
      ),
    ).toBe(50_000);
  });

  it("shows no amount for an ending before any money moved", () => {
    expect(onchainTransferHistoryAmount(ended("cancelled"))).toBeNull();
    expect(
      onchainTransferHistoryAmount(ended("denied", { status: "denied" })),
    ).toBeNull();
  });
});

describe("phaseHint", () => {
  const amounts = {
    btc: (sat: number) => `${sat / 100_000_000} BTC`,
    display: (sat: number) => `${sat} shown`,
    exact: (sat: number) => `${sat} exact`,
    sats: (sat: number) => `${sat} sat`,
  };
  const t = (key: string) => `${key}:{amount}{received}{missing}{total}`;
  const hint = (
    overrides: Parameters<typeof onchainTransferViewFixture>[0],
    sendBusy = false,
  ) => phaseHint(onchainTransferViewFixture(overrides), sendBusy, t, amounts);

  it("tells an unpaid send whether its payment is going out", () => {
    expect(hint({ phase: "waitingForDetails" })).toBe(
      "onchainSendUnpaidHint:{amount}{received}{missing}{total}",
    );
    expect(hint({ phase: "waitingForDetails" }, true)).toMatch(
      /^onchainSendPayingHint/,
    );
  });

  it("asks for the deposit in sats and bitcoin, and tells a short deposit what is missing", () => {
    expect(hint({ direction: "receive", phase: "awaitingDeposit" })).toBe(
      "onchainReceiveAwaitingDepositHint:101000 sat (0.00101 BTC){received}{missing}{total}",
    );
    expect(
      hint({
        direction: "receive",
        phase: "shortDeposit",
        update: onchainTransferUpdateFixture(transfer.id, {
          status: "fundsSeen",
          receivedAmount: 60_000,
        }),
      }),
    ).toBe(
      "onchainReceiveShortDepositHint:{amount}60000 exact41000 exact101000 exact",
    );
  });

  it("lets the operator's reason explain an ending, and says nothing while a deposit is processed", () => {
    expect(
      hint({
        phase: "denied",
        update: onchainTransferUpdateFixture(transfer.id, {
          status: "denied",
          reason: " Paused ",
        }),
      }),
    ).toBe("Paused");
    expect(hint({ phase: "refunded" })).toMatch(/^onchainTransferRefundedHint/);
    expect(hint({ direction: "receive", phase: "depositSeen" })).toBeNull();
  });
});
