import { encodeNpub, Pubkey } from "@linky-fit/linkstr";

import { PushStorage } from "./storage";
import type {
  PushNotificationData,
  StoredNativeSubscription,
  StoredReminder,
  StoredSubscription,
} from "./types";

interface PushDelivery {
  deliverWeb(
    subscription: StoredSubscription,
    payloadData: PushNotificationData,
  ): Promise<void>;
  deliverNative(
    subscription: StoredNativeSubscription,
    payloadData: PushNotificationData,
  ): Promise<void>;
}

interface ReminderDispatcherOptions {
  storage: PushStorage;
  pushDelivery: PushDelivery;
  intervalMs?: number;
}

export const REMINDER_DISPATCH_INTERVAL_MS = 15 * 1000;

// The guard accepted 64 hex chars; a value that is not a curve point cannot
// be encoded and would never have a subscription anyway.
const readPubkey = (value: string): Pubkey | null => {
  try {
    return Pubkey.make(value);
  } catch {
    return null;
  }
};
/**
 * A reminder this far past its time is dropped instead of sent late: it is
 * about a payment the user already dealt with.
 */
export const REMINDER_STALE_AFTER_SECONDS = 60 * 60;
/** As many connections as Expo's own server SDK opens. */
export const MAX_CONCURRENT_REMINDERS = 6;

/**
 * Sends "a recurring payment is ready" pushes at the times the app
 * registered. The service knows only that a pubkey wants a nudge at a
 * moment; amounts and recipients never leave the device.
 */
export class ReminderDispatcher {
  private readonly storage: PushStorage;
  private readonly pushDelivery: PushDelivery;
  private readonly intervalMs: number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly workers = new Set<Promise<void>>();
  private dueThroughSec = 0;

  constructor(options: ReminderDispatcherOptions) {
    this.storage = options.storage;
    this.pushDelivery = options.pushDelivery;
    this.intervalMs = options.intervalMs ?? REMINDER_DISPATCH_INTERVAL_MS;
  }

  start(): void {
    if (this.timer !== null) return;
    this.timer = setInterval(() => {
      void this.dispatch(Date.now());
    }, this.intervalMs);
  }

  async stop(): Promise<void> {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    await Promise.all(this.workers);
  }

  /** Returns how many reminders the workers started this tick attempted to deliver. */
  async dispatch(nowMs: number): Promise<number> {
    this.dueThroughSec = Math.floor(nowMs / 1000);
    this.storage.dropStaleReminders(
      this.dueThroughSec - REMINDER_STALE_AFTER_SECONDS,
    );
    let delivered = 0;
    const sendUntilNoneDue = async () => {
      let reminder: StoredReminder | null;
      while (
        (reminder = this.storage.takeDueReminder(this.dueThroughSec)) !== null
      ) {
        if (await this.deliver(reminder)) delivered += 1;
      }
    };
    const available = MAX_CONCURRENT_REMINDERS - this.workers.size;
    await Promise.all(
      Array.from({ length: available }, () => {
        const worker = sendUntilNoneDue().finally(() =>
          this.workers.delete(worker),
        );
        this.workers.add(worker);
        return worker;
      }),
    );
    return delivered;
  }

  /** Resolves to whether the pubkey has a device to send to; never rejects over a failed push. */
  private async deliver(reminder: StoredReminder): Promise<boolean> {
    const recipient = readPubkey(reminder.pubkey);
    if (recipient === null) return false;
    const subscriptions =
      this.storage
        .getSubscriptionsForPubkeys([reminder.pubkey])
        .get(reminder.pubkey) ?? [];
    const nativeSubscriptions =
      this.storage
        .getNativeSubscriptionsForPubkeys([reminder.pubkey])
        .get(reminder.pubkey) ?? [];
    if (subscriptions.length === 0 && nativeSubscriptions.length === 0) {
      console.debug(
        `[push] skipped reminder without matching subscriptions notifyAt=${reminder.notifyAtSec}`,
      );
      return false;
    }
    const payloadData: PushNotificationData = {
      type: "recurring_reminder",
      recipientPubkey: recipient,
      recipientNpub: encodeNpub(recipient),
      notifyAtSec: reminder.notifyAtSec,
    };
    const deliveries: Array<Promise<void>> = [
      ...subscriptions.map((subscription) =>
        this.pushDelivery
          .deliverWeb(subscription, payloadData)
          .catch((error) => {
            console.warn(
              `[push] failed to deliver reminder notifyAt=${reminder.notifyAtSec}`,
              error instanceof Error ? error.message : "Unknown delivery error",
            );
          }),
      ),
      ...nativeSubscriptions.map((subscription) =>
        this.pushDelivery
          .deliverNative(subscription, payloadData)
          .catch((error) => {
            console.warn(
              `[push] failed to deliver native reminder notifyAt=${reminder.notifyAtSec}`,
              error,
            );
          }),
      ),
    ];
    await Promise.all(deliveries);
    return true;
  }
}
