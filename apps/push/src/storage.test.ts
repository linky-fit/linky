import { describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";

import {
  PushStorage,
  StorageConflictError,
  StorageLimitError,
} from "./storage";
import { createStoragePath, removeStoragePath } from "./testSupport";
import type {
  NativePushSubscriptionData,
  WebPushSubscriptionData,
} from "./types";

const pubkeyA = "a".repeat(64);
const pubkeyB = "b".repeat(64);
const nowMs = 1_000_000;

function webSubscription(endpoint: string): WebPushSubscriptionData {
  return {
    endpoint,
    expirationTime: null,
    keys: { p256dh: `p256dh-${endpoint}`, auth: `auth-${endpoint}` },
  };
}

function nativeDevice(token: string): NativePushSubscriptionData {
  return { platform: "android", token, dataOnly: false };
}

const registerDefaults = {
  cleanupLegacySubscriptions: false,
  installationId: null,
  consumedChallengeNonces: [],
  maxPubkeysPerSubscription: 8,
  maxSubscriptionsPerPubkey: 16,
  nowMs,
};

function withStorage(run: (storage: PushStorage, path: string) => void): void {
  const storagePath = createStoragePath("linky-push-storage-");
  const storage = new PushStorage(storagePath);
  try {
    run(storage, storagePath);
  } finally {
    storage.close();
    removeStoragePath(storagePath);
  }
}

function webEndpointsFor(storage: PushStorage, pubkey: string): string[] {
  return (storage.getSubscriptionsForPubkeys([pubkey]).get(pubkey) ?? []).map(
    (subscription) => subscription.endpoint,
  );
}

function nativeTokensFor(storage: PushStorage, pubkey: string): string[] {
  return (
    storage.getNativeSubscriptionsForPubkeys([pubkey]).get(pubkey) ?? []
  ).map((subscription) => subscription.token);
}

describe("PushStorage web subscriptions", () => {
  it("enforces the per-pubkey and per-subscription limits", () => {
    withStorage((storage) => {
      storage.registerSubscription({
        ...registerDefaults,
        maxSubscriptionsPerPubkey: 1,
        subscription: webSubscription("https://push/a"),
        recipientPubkeys: [pubkeyA],
      });

      expect(() =>
        storage.registerSubscription({
          ...registerDefaults,
          maxSubscriptionsPerPubkey: 1,
          subscription: webSubscription("https://push/b"),
          recipientPubkeys: [pubkeyA],
        }),
      ).toThrow(StorageLimitError);
      expect(webEndpointsFor(storage, pubkeyA)).toEqual(["https://push/a"]);

      expect(() =>
        storage.registerSubscription({
          ...registerDefaults,
          maxSubscriptionsPerPubkey: 1,
          subscription: webSubscription("https://push/a"),
          recipientPubkeys: [pubkeyA],
        }),
      ).not.toThrow();

      expect(() =>
        storage.registerSubscription({
          ...registerDefaults,
          maxPubkeysPerSubscription: 1,
          subscription: webSubscription("https://push/c"),
          recipientPubkeys: [pubkeyA, pubkeyB],
        }),
      ).toThrow(StorageLimitError);
    });
  });
});

describe("PushStorage native platform migration", () => {
  function createLegacyDatabase(storagePath: string): void {
    const db = new Database(storagePath, { create: true });
    db.exec(`
      CREATE TABLE native_subscriptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        token TEXT NOT NULL UNIQUE,
        installation_id TEXT,
        platform TEXT NOT NULL CHECK (platform IN ('android')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE native_subscription_pubkeys (
        subscription_id INTEGER NOT NULL,
        pubkey TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (subscription_id, pubkey),
        FOREIGN KEY (subscription_id) REFERENCES native_subscriptions(id) ON DELETE CASCADE
      );
      CREATE UNIQUE INDEX idx_native_subscriptions_installation_id
      ON native_subscriptions (installation_id)
      WHERE installation_id IS NOT NULL;
      INSERT INTO native_subscriptions VALUES
        (7, 'token-legacy', 'install-legacy', 'android', 1, 2);
      INSERT INTO native_subscription_pubkeys VALUES (7, '${pubkeyA}', 1);
    `);
    db.close();
  }

  it("rebuilds an android-only table so expo devices register, keeping rows and cascades", () => {
    const storagePath = createStoragePath("linky-push-migration-");
    createLegacyDatabase(storagePath);
    try {
      for (let open = 0; open < 2; open += 1) {
        const storage = new PushStorage(storagePath);
        storage.close();
      }

      const storage = new PushStorage(storagePath);
      try {
        expect(
          storage.getNativeSubscriptionsForPubkeys([pubkeyA]).get(pubkeyA),
        ).toEqual([
          {
            id: 7,
            platform: "android",
            token: "token-legacy",
            dataOnly: false,
          },
        ]);

        storage.registerNativeSubscription({
          ...registerDefaults,
          device: {
            platform: "expo",
            token: "ExponentPushToken[abc]",
            dataOnly: false,
          },
          recipientPubkeys: [pubkeyB],
        });
        expect(nativeTokensFor(storage, pubkeyB)).toEqual([
          "ExponentPushToken[abc]",
        ]);

        // The installation id index survives: re-registering replaces the token.
        storage.registerNativeSubscription({
          ...registerDefaults,
          installationId: "install-legacy",
          device: nativeDevice("token-renewed"),
          recipientPubkeys: [pubkeyA],
        });
        expect(nativeTokensFor(storage, pubkeyA)).toEqual(["token-renewed"]);

        // The pubkey foreign key still cascades.
        storage.removeNativeSubscriptionById(7);
        expect(nativeTokensFor(storage, pubkeyA)).toEqual([]);
      } finally {
        storage.close();
      }

      const db = new Database(storagePath, { readonly: true });
      expect(
        db
          .query(
            "SELECT name FROM sqlite_master WHERE name = 'idx_native_subscriptions_installation_id'",
          )
          .all(),
      ).toHaveLength(1);
      expect(
        db
          .query("SELECT subscription_id FROM native_subscription_pubkeys")
          .all(),
      ).toEqual([{ subscription_id: 8 }]);
      db.close();
    } finally {
      removeStoragePath(storagePath);
    }
  });
});

describe("PushStorage challenges", () => {
  it("issues challenges that are consumed exactly once by a registration", () => {
    withStorage((storage) => {
      const nonce = storage.createChallenge(
        pubkeyA,
        "subscribe",
        nowMs + 1000,
        nowMs,
      );
      expect(storage.getChallenge(nonce)).toEqual({
        nonce,
        pubkey: pubkeyA,
        action: "subscribe",
        expiresAt: nowMs + 1000,
        usedAt: null,
      });

      storage.registerSubscription({
        ...registerDefaults,
        consumedChallengeNonces: [nonce],
        subscription: webSubscription("https://push/a"),
        recipientPubkeys: [pubkeyA],
      });
      expect(storage.getChallenge(nonce)?.usedAt).toBe(nowMs);

      expect(() =>
        storage.registerSubscription({
          ...registerDefaults,
          consumedChallengeNonces: [nonce],
          subscription: webSubscription("https://push/b"),
          recipientPubkeys: [pubkeyA],
        }),
      ).toThrow(StorageConflictError);
      expect(webEndpointsFor(storage, pubkeyA)).toEqual(["https://push/a"]);
    });
  });

  it("rejects expired challenges and prunes them", () => {
    withStorage((storage) => {
      const nonce = storage.createChallenge(
        pubkeyA,
        "unsubscribe",
        nowMs + 1000,
        nowMs,
      );

      expect(() =>
        storage.registerSubscription({
          ...registerDefaults,
          nowMs: nowMs + 1000,
          consumedChallengeNonces: [nonce],
          subscription: webSubscription("https://push/a"),
          recipientPubkeys: [pubkeyA],
        }),
      ).toThrow(StorageConflictError);

      storage.pruneChallenges(nowMs + 1000);
      expect(storage.getChallenge(nonce)).toBeNull();
    });
  });
});

describe("PushStorage recurring reminders", () => {
  const reminderDefaults = {
    consumedChallengeNonces: [],
    maxRemindersPerPubkey: 32,
    nowMs,
  };
  const nowSec = Math.floor(nowMs / 1000);

  it("enforces the per-pubkey limit and consumes the challenge", () => {
    withStorage((storage) => {
      expect(() =>
        storage.replaceReminders({
          ...reminderDefaults,
          maxRemindersPerPubkey: 2,
          pubkey: pubkeyA,
          notifyAtSecs: [nowSec + 1, nowSec + 2, nowSec + 3],
        }),
      ).toThrow(StorageLimitError);

      const nonce = storage.createChallenge(
        pubkeyA,
        "subscribe",
        nowMs + 60_000,
        nowMs,
      );
      storage.replaceReminders({
        ...reminderDefaults,
        consumedChallengeNonces: [nonce],
        pubkey: pubkeyA,
        notifyAtSecs: [nowSec + 1],
      });
      expect(() =>
        storage.replaceReminders({
          ...reminderDefaults,
          consumedChallengeNonces: [nonce],
          pubkey: pubkeyA,
          notifyAtSecs: [],
        }),
      ).toThrow(StorageConflictError);
    });
  });

  it("keeps a waiting reminder without restoring a claimed one on resync", () => {
    withStorage((storage) => {
      const reminders = {
        ...reminderDefaults,
        pubkey: pubkeyA,
        notifyAtSecs: [nowSec + 1, nowSec + 2],
      };
      storage.replaceReminders(reminders);
      expect(storage.takeDueReminder(nowSec + 1)?.notifyAtSec).toBe(nowSec + 1);
      storage.replaceReminders({ ...reminders, nowMs: nowMs + 1000 });
      expect(storage.getReminders(pubkeyA)).toEqual([nowSec + 2]);
      storage.replaceReminders({ ...reminders, nowMs: nowMs + 3000 });
      expect(storage.takeDueReminder(nowSec + 3)?.notifyAtSec).toBe(nowSec + 2);
      expect(storage.takeDueReminder(nowSec + 3)).toBeNull();
    });
  });

  it("hands out due reminders once and forgets stale ones unsent", () => {
    withStorage((storage) => {
      storage.replaceReminders({
        ...reminderDefaults,
        pubkey: pubkeyA,
        notifyAtSecs: [nowSec + 10, nowSec + 100, nowSec + 5000],
      });
      storage.dropStaleReminders(nowSec + 5 - 3600);
      expect(storage.takeDueReminder(nowSec + 5)).toBeNull();
      expect(storage.takeDueReminder(nowSec + 100)).toEqual({
        pubkey: pubkeyA,
        notifyAtSec: nowSec + 10,
      });
      expect(storage.takeDueReminder(nowSec + 100)).toEqual({
        pubkey: pubkeyA,
        notifyAtSec: nowSec + 100,
      });
      expect(storage.takeDueReminder(nowSec + 100)).toBeNull();
      // The service was down for hours: the remaining one is stale, not sent.
      storage.dropStaleReminders(nowSec + 20_000 - 3600);
      expect(storage.takeDueReminder(nowSec + 20_000)).toBeNull();
      expect(storage.getReminders(pubkeyA)).toEqual([]);
    });
  });
});

it("forgets one identity across devices without removing a shared endpoint", () => {
  withStorage((storage) => {
    storage.registerSubscription({
      ...registerDefaults,
      subscription: webSubscription("https://push/shared"),
      recipientPubkeys: [pubkeyA, pubkeyB],
    });
    storage.registerNativeSubscription({
      ...registerDefaults,
      device: nativeDevice("phone"),
      recipientPubkeys: [pubkeyA],
    });
    storage.replaceReminders({
      ...registerDefaults,
      pubkey: pubkeyA,
      notifyAtSecs: [2000],
      maxRemindersPerPubkey: 8,
    });
    storage.forgetIdentity(pubkeyA, [], nowMs);
    expect(storage.getSubscribedPubkeys()).toEqual([pubkeyB]);
    expect(webEndpointsFor(storage, pubkeyB)).toEqual(["https://push/shared"]);
    expect(nativeTokensFor(storage, pubkeyA)).toEqual([]);
    expect(storage.getReminders(pubkeyA)).toEqual([]);
  });
});
