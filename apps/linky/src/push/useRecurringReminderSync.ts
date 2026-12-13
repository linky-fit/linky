import { identityFromNsec } from "@linky-fit/linkstr";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { RECURRING_REMINDERS_SYNCED_STORAGE_KEY_PREFIX } from "@linky-fit/linky-core/utils/constants";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import {
  RECURRING_REMINDER_GRACE_SEC,
  reminderNotesFor,
  reminderTimesFor,
  type RecurringPaymentOrder,
} from "@linky-fit/recurring-payment";
import React from "react";
import type { RecurringReminderNotes } from "../platform/recurringReminderNotes.web";

export const useRecurringReminderSync = ({
  currentNsec,
  enabled,
  kv,
  orders,
  storeReminderNotes,
  syncReminders,
}: {
  currentNsec: string | null;
  enabled: boolean;
  orders: ReadonlyArray<RecurringPaymentOrder>;
  kv: KeyValuePort;
  syncReminders: (
    nsec: string,
    notifyAtSecs: readonly number[],
  ) => Promise<{ success: boolean; error?: string }>;
  storeReminderNotes?: (notes: RecurringReminderNotes) => Promise<void>;
}): void => {
  const [nowSec, setNowSec] = React.useState(nowSeconds);
  const reminders = React.useMemo(
    () => ({
      times: reminderTimesFor(orders, nowSec),
      notes: reminderNotesFor(orders, nowSec),
    }),
    [nowSec, orders],
  );
  const nextAt = reminders.times[0];

  React.useEffect(() => {
    if (nextAt === undefined) return;
    const t = setTimeout(
      () => setNowSec(nowSeconds()),
      Math.min(
        (nextAt - RECURRING_REMINDER_GRACE_SEC) * 1000 - Date.now(),
        2 ** 31 - 1,
      ),
    );
    return () => clearTimeout(t);
  }, [nextAt, nowSec]);

  const timesKey = reminders.times.join(",");
  const notesKey = JSON.stringify([...reminders.notes]);
  const latest = useLatest(reminders);

  React.useEffect(() => {
    if (!enabled || !currentNsec) return;
    let cancelled = false;
    const t = setTimeout(() => {
      void (async () => {
        const { times, notes } = latest.current;
        const key = times.join(",");
        await storeReminderNotes?.(notes).catch(() => {});
        const pub = !cancelled ? identityFromNsec(currentNsec)?.pubkey : null;
        if (!pub) return;
        const sk = `${RECURRING_REMINDERS_SYNCED_STORAGE_KEY_PREFIX}${pub}`;
        const [atText, ...rest] = (kv.getItem(sk) ?? "").split(":");
        const now = Date.now();
        if (
          rest.join(":") === key &&
          now - Number.parseInt(atText ?? "", 10) < 12 * 3_600_000
        )
          return;
        const res = await syncReminders(currentNsec, times);
        if (cancelled) return;
        if (res.success) kv.setItem(sk, `${now}:${key}`);
        reportAppLog({
          tag: "recurring.remindersSynced",
          summary: res.success
            ? `recurring reminders synced (${times.length})`
            : "recurring reminders sync failed",
          payload: {
            count: times.length,
            notifyAtSecs: times,
            ...(res.success ? {} : { error: res.error ?? "unknown" }),
          },
        });
      })();
    }, 2_000);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [
    currentNsec,
    enabled,
    kv,
    latest,
    notesKey,
    storeReminderNotes,
    syncReminders,
    timesKey,
  ]);
};
