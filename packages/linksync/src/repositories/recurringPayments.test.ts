import { createId } from "@linky-fit/domain";
import { describe, expect, it } from "vitest";
import { linkyStore, runNow } from "../testing/linky";
import {
  makeRecurringPaymentsRepository,
  normalizeRecurringPayment,
} from "./recurringPayments";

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
  it("skips a row whose schedule is still arriving column by column", () => {
    const { store } = linkyStore();
    const payments = makeRecurringPaymentsRepository(store);
    const row = payment();
    runNow(payments.insert(row));
    const stored = runNow(payments.byId(row.id));
    expect(stored).not.toBeNull();
    if (stored === null) return;
    expect(normalizeRecurringPayment(stored)).not.toBeNull();
    for (const column of [
      "intervalUnit",
      "unit",
      "mintUrl",
      "rail",
      "progress",
    ] as const) {
      expect(
        normalizeRecurringPayment({ ...stored, [column]: null }),
      ).toBeNull();
    }
  });

  it("lists a removed payment with its last mint, rail and progress", () => {
    const { store } = linkyStore();
    const payments = makeRecurringPaymentsRepository(store);
    const removed = payment();
    const kept = payment();
    runNow(payments.insert(removed));
    runNow(payments.insert(kept));
    runNow(payments.update(removed.id, { progress: progress(4, 5_000) }));
    runNow(payments.remove(removed.id));
    expect(runNow(payments.deleted)).toMatchObject([
      {
        id: removed.id,
        mintUrl: "https://mint.example",
        rail: "cashu",
        progress: progress(4, 5_000),
      },
    ]);
  });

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
