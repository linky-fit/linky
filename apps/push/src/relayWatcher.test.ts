import {
  derivePubkey,
  NostrSecretKey,
  WrapId,
  type DeliveredPushWrap,
} from "@linky-fit/linkstr";
import { describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";

import { RelayWatcher } from "./relayWatcher";
import { PushStorage } from "./storage";
import { createStoragePath, removeStoragePath } from "./testSupport";
import type {
  PushNotificationData,
  StoredNativeSubscription,
  StoredSubscription,
} from "./types";

const recipient = derivePubkey(NostrSecretKey.make(new Uint8Array(32).fill(1)));

interface DeliveryRecord<T> {
  subscription: T;
  payloadData: PushNotificationData;
}

class RecordingPushDelivery {
  readonly webDeliveries: Array<DeliveryRecord<StoredSubscription>> = [];
  readonly nativeDeliveries: Array<DeliveryRecord<StoredNativeSubscription>> =
    [];

  deliverWeb(
    subscription: StoredSubscription,
    payloadData: PushNotificationData,
  ): Promise<void> {
    this.webDeliveries.push({ subscription, payloadData });
    return Promise.resolve();
  }

  deliverNative(
    subscription: StoredNativeSubscription,
    payloadData: PushNotificationData,
  ): Promise<void> {
    this.nativeDeliveries.push({ subscription, payloadData });
    return Promise.resolve();
  }
}

interface WatcherHarness {
  storagePath: string;
  storage: PushStorage;
  pushDelivery: RecordingPushDelivery;
  watcher: RelayWatcher;
}

function createHarness(): WatcherHarness {
  const storagePath = createStoragePath("linky-relay-watcher-");
  const storage = new PushStorage(storagePath);
  const pushDelivery = new RecordingPushDelivery();
  const watcher = new RelayWatcher({
    relayUrls: [],
    storage,
    pushDelivery,
  });
  return { storagePath, storage, pushDelivery, watcher };
}

async function withHarness(
  run: (harness: WatcherHarness) => Promise<void>,
): Promise<void> {
  const harness = createHarness();
  try {
    await run(harness);
  } finally {
    harness.storage.close();
    removeStoragePath(harness.storagePath);
  }
}

function registerWebSubscription(storage: PushStorage): void {
  storage.registerSubscription({
    cleanupLegacySubscriptions: false,
    installationId: null,
    subscription: {
      endpoint: "https://example.com/push",
      expirationTime: null,
      keys: {
        p256dh: "p256dh",
        auth: "auth",
      },
    },
    recipientPubkeys: [recipient],
    consumedChallengeNonces: [],
    maxPubkeysPerSubscription: 1,
    maxSubscriptionsPerPubkey: 1,
    nowMs: 1,
  });
}

function deliveredWrap(id: number): DeliveredPushWrap {
  return {
    delivery: "live",
    wrap: {
      wrapId: WrapId.make(id.toString(16).padStart(64, "0")),
      recipient,
      createdAt: 1_754_000_000,
    },
  };
}

function hasSeenEvent(storagePath: string, eventId: string): boolean {
  const db = new Database(storagePath);
  try {
    return (
      db
        .query("SELECT event_id FROM seen_events WHERE event_id = ?")
        .get(eventId) !== null
    );
  } finally {
    db.close();
  }
}

describe("RelayWatcher", () => {
  it("delivers a live wrap and records it in the seen ledger", async () => {
    await withHarness(
      async ({ storage, storagePath, pushDelivery, watcher }) => {
        registerWebSubscription(storage);
        const original = deliveredWrap(1);
        const event = {
          ...original,
          wrap: { ...original.wrap, relayHints: ["wss://attacker.example"] },
        };

        await watcher.handleDelivered(event);

        expect(pushDelivery.webDeliveries).toHaveLength(1);
        expect(pushDelivery.webDeliveries[0]?.payloadData).not.toHaveProperty(
          "relayHints",
        );
        expect(pushDelivery.nativeDeliveries).toHaveLength(0);
        expect(hasSeenEvent(storagePath, event.wrap.wrapId)).toBe(true);
      },
    );
  });
});
