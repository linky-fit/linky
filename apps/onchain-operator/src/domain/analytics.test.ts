import { describe, expect, it } from "vitest";
import { monthlyAnalytics, transferAnalytics } from "./analytics";
import { operatorTransferOf as transferOf } from "./testing/transfers";

const all = () => true;

describe("transferAnalytics", () => {
  it("counts a transfer closed by hand as its outcome and leaves test transfers out", () => {
    const stats = transferAnalytics(
      [
        {
          ...transferOf({ status: "fundsReceived", amount: 100_000 }),
          closedByHand: "completed",
        },
        { ...transferOf({ status: "accepted" }), closedByHand: "cancelled" },
        { ...transferOf({ status: "completed" }), isTest: true },
        { ...transferOf({ status: null }), isTest: true },
      ],
      all,
    );
    expect(stats.completed.count).toBe(1);
    expect(stats.completed.amount).toBe(100_000);
    expect(stats.outcomes).toEqual({
      completed: 1,
      open: 0,
      refunded: 0,
      cancelled: 1,
      denied: 0,
    });
    expect(
      monthlyAnalytics(
        [{ ...transferOf({ status: "completed" }), isTest: true }],
        "UTC",
      ),
    ).toEqual([]);
  });

  it("counts only completed transfers toward the amount, what users sent and the fees", () => {
    const stats = transferAnalytics(
      [
        transferOf({ status: "completed", amount: 100_000, fee: 1_000 }),
        transferOf({ status: "completed", amount: 50_000, fee: 500 }),
        transferOf({ status: "refunded", amount: 70_000, fee: 700 }),
        transferOf({ status: "cancelled", amount: 80_000, fee: 800 }),
        transferOf({ status: "denied", amount: 90_000, fee: 900 }),
        transferOf({ status: "fundsReceived", amount: 60_000, fee: 600 }),
        transferOf({ status: null, amount: 40_000 }),
      ],
      all,
    );
    expect(stats.completed).toEqual({
      count: 2,
      amount: 150_000,
      sent: 151_500,
      fees: 1_500,
    });
  });
});
