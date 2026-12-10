import { createId } from "@linky-fit/domain";
import { describe, expect, it } from "vitest";
import { linkyStore, runNow } from "../testing/linky";
import { makeRecurringPaymentsRepository } from "./recurringPayments";

const progress = (runCount: number, nextDueAtSec: number) =>
  JSON.stringify({ runCount, nextDueAtSec });

const payment = () => ({
  id: createId<"RecurringPayment">(),
  createdAtSec: 100,
  contactId: createId<"Contact">(),
  mintUrl: "https://mint.example",
  rail: "cashu",
  amount: 2100,
  unit: "sat",
  intervalUnit: "month",
  intervalCount: 1,
  anchorAtSec: 1_000,
  progress: progress(0, 1_000),
});

describe("recurring payments repository", () => {
  it("does not list a payment whose old-shard copy was tombstoned by a move", () => {
    const { store } = linkyStore();
    const payments = makeRecurringPaymentsRepository(store);
    const row = payment();
    runNow(payments.insert(row));
    runNow(store.rotate("contacts"));
    runNow(payments.update(row.id, { progress: progress(1, 3_000) }));
    expect(runNow(payments.all)).toMatchObject([
      { id: row.id, progress: progress(1, 3_000) },
    ]);
    expect(runNow(payments.deleted)).toEqual([]);
  });
});
