import {
  readRecurringPaymentOrder,
  type RecurringPaymentOrder,
} from "@linky-fit/recurring-payment";
import { Option } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { liveAtom } from "../session/live";
import { recurringPaymentsRepositoryAtom } from "../session/store";
import { armAtoms } from "../shell/arm";
import { ownerCommandsAtom } from "../shell/ownerCommands";

export interface RecurringSchedulerCommands {
  /** One scheduler pass over every payment. */
  readonly runNow: () => Promise<void>;
  /** Checks every order's current envelope again, as after a wallet restore. */
  readonly recoverEnvelopes: () => Promise<void>;
}

/** The page's one scheduler, mounted by the wallet composition. */
export const recurringSchedulerAtom =
  ownerCommandsAtom<RecurringSchedulerCommands>();

/** The payment whose delete was tapped once; a second tap within 5 s deletes it. */
export const recurringDeleteArm = armAtoms<string>(5000);

const recurringReadAtom = liveAtom(
  recurringPaymentsRepositoryAtom,
  (recurringPayments) => recurringPayments,
);

/** Live recurring payments, soonest due first; null until the first read answers, so an empty list means there are none. */
export const recurringPaymentOrdersAtom = Atom.keepAlive(
  Atom.readable((get): ReadonlyArray<RecurringPaymentOrder> | null =>
    Option.getOrNull(
      Option.map(AsyncResult.value(get(recurringReadAtom)), (records) =>
        records
          .flatMap((record) => {
            const order = readRecurringPaymentOrder(record);
            return order === null ? [] : [order];
          })
          .sort((a, b) => a.schedule.nextDueAtSec - b.schedule.nextDueAtSec),
      ),
    ),
  ),
);

/** The recipient and amount a new recurring payment starts from, left by the screen or link that opened the form. */
export const recurringPaymentPrefillAtom = Atom.keepAlive(
  Atom.make<{
    readonly amountSat: number | null;
    readonly contactId: string;
  } | null>(null),
);
