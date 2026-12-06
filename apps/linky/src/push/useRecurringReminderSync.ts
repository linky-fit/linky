import { identityFromNsec } from "@linky-fit/linkstr";
import {
  RECURRING_REMINDER_GRACE_SEC,
  reminderNotesFor,
  reminderTimesFor,
  type RecurringPaymentOrder,
} from "@linky-fit/recurring-payment";
import type { RecurringReminderNotes } from "../platform/recurringReminderNotes.web";
import React from "react";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { RECURRING_REMINDERS_SYNCED_STORAGE_KEY_PREFIX } from "@linky-fit/linky-core/utils/constants";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
const SYNC_DEBOUNCE_MS = 2_000;
/** Re-send an unchanged set this often so a server that lost it recovers. */
const RESYNC_AFTER_MS = 12 * 60 * 60 * 1000;
/** setTimeout fires at once for a longer delay. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

type SyncRecurringReminders = (
  currentNsec: string,
  notifyAtSecs: readonly number[],
) => Promise<{ success: boolean; error?: string }>;

interface UseRecurringReminderSyncParams {
  currentNsec: string | null;
  enabled: boolean;
  orders: ReadonlyArray<RecurringPaymentOrder>;
  /** Holds when the current set was last synced. */
  kv: KeyValuePort;
  /** The app's push registration, which knows its push service. */
  loadPush: () => Promise<{ syncRecurringReminders: SyncRecurringReminders }>;
  /** Keeps the notes due at each time for whatever names the reminder on the device. */
  storeReminderNotes: (notes: RecurringReminderNotes) => Promise<void>;
}

interface SyncedRemindersRecord {
  atMs: number;
  key: string;
}

const readSynced = (
  kv: KeyValuePort,
  storageKey: string,
): SyncedRemindersRecord | null => {
  const raw = kv.getItem(storageKey);
  if (!raw) return null;
  const [atMsText, ...rest] = raw.split(":");
  const atMs = Number.parseInt(atMsText ?? "", 10);
  return Number.isFinite(atMs) ? { atMs, key: rest.join(":") } : null;
};

/**
 * Keeps the push service's reminder set for this identity equal to the due
 * times still ahead (plus the grace), and stores the notes due at each time on
 * the device for the service worker to name them. When a due time passes, this
 * running app sends the payment and drops its reminder from the set, so only a
 * run no running app handled nudges the user. Every device syncs, with push
 * registered or not; the server sees times, never notes, amounts or recipients.
 */
export const useRecurringReminderSync = ({
  currentNsec,
  enabled,
  kv,
  loadPush,
  orders,
  storeReminderNotes,
}: UseRecurringReminderSyncParams): void => {
  const [nowSec, setNowSec] = React.useState(nowSeconds);
  const reminders = React.useMemo(
    () => ({
      times: reminderTimesFor(orders, nowSec),
      notes: reminderNotesFor(orders, nowSec),
    }),
    [nowSec, orders],
  );
  const nextNotifyAtSec = reminders.times[0];

  React.useEffect(() => {
    if (nextNotifyAtSec === undefined) return;
    const dueInMs =
      (nextNotifyAtSec - RECURRING_REMINDER_GRACE_SEC) * 1000 - Date.now();
    const timeout = setTimeout(
      () => setNowSec(nowSeconds()),
      Math.min(dueInMs, MAX_TIMEOUT_MS),
    );
    return () => clearTimeout(timeout);
  }, [nextNotifyAtSec, nowSec]);

  const timesKey = reminders.times.join(",");
  const notesKey = JSON.stringify([...reminders.notes]);
  const latestReminders = useLatest(reminders);

  React.useEffect(() => {
    if (!enabled || !currentNsec) return;
    let cancelled = false;
    const timeout = setTimeout(() => {
      void (async () => {
        const { syncRecurringReminders } = await loadPush();
        if (cancelled) return;

        const { times: notifyAtSecs, notes } = latestReminders.current;
        const syncedKey = notifyAtSecs.join(",");
        await storeReminderNotes(notes).catch((error: unknown) => {
          console.warn("[linky][recurring] reminder notes not stored", error);
        });
        if (cancelled) return;

        const pubkey = identityFromNsec(currentNsec)?.pubkey;
        if (!pubkey) return;
        const storageKey = `${RECURRING_REMINDERS_SYNCED_STORAGE_KEY_PREFIX}${pubkey}`;
        const synced = readSynced(kv, storageKey);
        const nowMs = Date.now();
        if (
          synced !== null &&
          synced.key === syncedKey &&
          nowMs - synced.atMs < RESYNC_AFTER_MS
        ) {
          return;
        }
        const result = await syncRecurringReminders(currentNsec, notifyAtSecs);
        if (cancelled) return;
        if (result.success) {
          kv.setItem(storageKey, `${nowMs}:${syncedKey}`);
        }
        reportAppLog({
          tag: "recurring.remindersSynced",
          summary: result.success
            ? `recurring reminders synced (${notifyAtSecs.length})`
            : "recurring reminders sync failed",
          payload: {
            count: notifyAtSecs.length,
            notifyAtSecs,
            ...(result.success ? {} : { error: result.error ?? "unknown" }),
          },
        });
      })();
    }, SYNC_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [
    currentNsec,
    enabled,
    kv,
    latestReminders,
    loadPush,
    notesKey,
    storeReminderNotes,
    timesKey,
  ]);
};
