import {
  ContactId,
  type RecurringPaymentPatch as RepoPatch,
} from "@linky-fit/linksync";
import {
  currentTimeZone,
  type RecurringAmount,
  type RecurringInterval,
  type RecurringPaymentPatch,
} from "@linky-fit/recurring-payment";
export interface RecurringPaymentInput {
  amount: RecurringAmount;
  contactId: string;
  firstDueAtSec: number;
  interval: RecurringInterval;
  note: string | null;
}
export const recurringPaymentColumns = (
  i: RecurringPaymentInput,
  contactId: ContactId,
) => ({
  ...(i.note === null ? {} : { note: i.note }),
  contactId,
  amount: i.amount.amount,
  unit: i.amount.unit,
  intervalUnit: i.interval.unit,
  intervalCount: i.interval.count,
  anchorAtSec: i.firstDueAtSec,
  timeZone: currentTimeZone(),
});
export const readContactId = (contactId: string): ContactId | null => {
  const d = ContactId.fromUnknown(contactId);
  return d.ok ? d.value : null;
};
export const recurringPaymentUpdate = (
  p: RecurringPaymentPatch,
): RepoPatch => ({
  ...(p.lastRunAtSec !== undefined ? { lastRunAtSec: p.lastRunAtSec } : {}),
  ...(p.lastRunStatus !== undefined ? { lastRunStatus: p.lastRunStatus } : {}),
  ...(p.pausedAtSec !== undefined ? { pausedAtSec: p.pausedAtSec } : {}),
  ...(p.progress !== undefined ? { progress: p.progress } : {}),
});
