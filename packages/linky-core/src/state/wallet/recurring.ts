import {
  readRecurringPaymentOrder,
  type RecurringPaymentOrder,
} from "@linky-fit/recurring-payment";
import { Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { keep, keepRead } from "../platform";
import { liveAtom } from "../session/live";
import { recurringPaymentsRepositoryAtom } from "../session/store";
import { armAtoms } from "../shell/arm";
import { ownerCommandsAtom } from "../shell/ownerCommands";
export const recurringSchedulerAtom = ownerCommandsAtom<{
  readonly runNow: () => Promise<void>;
  readonly recoverEnvelopes: () => Promise<void>;
}>();
export const recurringDeleteArm = armAtoms<string>(5000);
const recurringReadAtom = liveAtom(recurringPaymentsRepositoryAtom, (r) => r);
export const recurringPaymentOrdersAtom = keepRead(
  (get): ReadonlyArray<RecurringPaymentOrder> | null =>
    Option.getOrNull(
      Option.map(AsyncResult.value(get(recurringReadAtom)), (records) =>
        records
          .flatMap((r) => {
            const order = readRecurringPaymentOrder(r);
            return order === null ? [] : [order];
          })
          .sort((a, b) => a.schedule.nextDueAtSec - b.schedule.nextDueAtSec),
      ),
    ),
);
export const recurringPaymentPrefillAtom = keep<{
  readonly amountSat: number | null;
  readonly contactId: string;
} | null>(null);
