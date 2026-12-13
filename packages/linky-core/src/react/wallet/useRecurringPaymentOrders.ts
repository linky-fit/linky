import * as RP from "@linky-fit/recurring-payment";
import { useMemo } from "react";
import * as CS from "../contacts/useContactSummaries";
import { useRecurringPaymentRecords } from "../useLinksync";

export const useRecurringPaymentOrders = (): RP.RecurringPaymentOrder[] => {
  const records = useRecurringPaymentRecords();
  return useMemo(
    () =>
      records
        .flatMap((r) => RP.readRecurringPaymentOrder(r) ?? [])
        .sort((a, b) => a.schedule.nextDueAtSec - b.schedule.nextDueAtSec),
    [records],
  );
};
export const recurringRecipientLabel = (
  o: RP.RecurringPaymentOrder,
  contacts: ReadonlyMap<string, CS.ContactSummary>,
) => {
  const c = contacts.get(o.contactId);
  return c ? CS.contactSummaryLabel(c) : "?";
};
