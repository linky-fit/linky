import {
  createIdFromString,
  type ContactId,
  type RecurringPaymentId,
} from "@linky-fit/domain";
import * as R from "..";

export const recurringPaymentIdFor = (k: string): RecurringPaymentId =>
  createIdFromString<"RecurringPayment">(`test/recurring/${k}`);
export const contactIdFor = (k: string): ContactId =>
  createIdFromString<"Contact">(`test/contact/${k}`);
export const HOUR = 3600;
export const DUE = 1_800_000_000;
export const MINT = "https://mint.example";

export const recurringColumnsFixture = (
  o: Partial<R.RecurringPaymentColumns> = {},
): R.RecurringPaymentColumns => ({
  id: recurringPaymentIdFor("rp-1"),
  createdAtSec: DUE - 10 * HOUR,
  contactId: contactIdFor("contact-1"),
  mintUrl: MINT,
  rail: "cashu",
  amount: 100,
  unit: "sat",
  note: null,
  intervalUnit: "hour",
  intervalCount: 6,
  anchorAtSec: DUE,
  timeZone: "UTC",
  progress: R.recurringProgressColumn({ runCount: 0, nextDueAtSec: DUE }),
  lastRunAtSec: null,
  lastRunStatus: null,
  pausedAtSec: null,
  ...o,
});

export function recurringOrderFixture(
  o: Partial<R.RecurringPaymentOrder> = {},
): R.RecurringPaymentOrder {
  const base = R.readRecurringPaymentOrder(recurringColumnsFixture());
  if (!base) throw new Error("invalid fixture");
  return { ...base, ...o };
}
