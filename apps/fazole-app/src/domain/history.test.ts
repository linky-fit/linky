import { createId } from "@linky-fit/domain";
import { describe, expect, it } from "vitest";
import { groupByDay, type HistoryEntry } from "./history";
import { CzkAmount } from "./money";
import type { Payment } from "./records";
import { VariableSymbol } from "./variableSymbol";

const paymentAt = (date: Date, status: Payment["status"]): Payment => ({
  id: createId<"Transaction">(),
  amountCzk: CzkAmount.make(10_000),
  tipCzk: null,
  vs: VariableSymbol.make("1234567890"),
  status,
  method: null,
  createdAtSec: date.getTime() / 1000,
  paidAtSec: null,
  bitcoin: null,
  cashuReceive: null,
  payerPubkey: null,
  hiddenAtSec: null,
});

const entryOf = (payment: Payment): HistoryEntry => ({
  kind: "payment",
  id: payment.id,
  atSec: payment.createdAtSec,
  receivedCzk: CzkAmount.make(payment.status === "paid" ? 10_000 : 0),
  payment,
});

describe("groupByDay", () => {
  it("totals what each local day received, newest day and entry first", () => {
    const morning = entryOf(paymentAt(new Date(2026, 11, 24, 0, 0), "paid"));
    const unpaid = entryOf(
      paymentAt(new Date(2026, 11, 24, 12, 0), "cancelled"),
    );
    const evening = entryOf(paymentAt(new Date(2026, 11, 24, 23, 59), "paid"));
    const nextDay = entryOf(paymentAt(new Date(2026, 11, 25, 0, 0), "paid"));

    expect(groupByDay([morning, nextDay, evening, unpaid])).toEqual([
      {
        startSec: new Date(2026, 11, 25).getTime() / 1000,
        paidTotal: 10_000,
        entries: [nextDay],
      },
      {
        startSec: new Date(2026, 11, 24).getTime() / 1000,
        paidTotal: 20_000,
        entries: [evening, unpaid, morning],
      },
    ]);
  });
});
