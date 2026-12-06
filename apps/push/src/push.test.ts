import { describe, expect, it, spyOn } from "bun:test";
import { createECDH, generateKeyPairSync, randomBytes } from "node:crypto";
import * as firebaseMessaging from "firebase-admin/messaging";
import * as webpush from "web-push";

import { PushDeliveryService } from "./push";
import { PushStorage } from "./storage";
import {
  createStoragePath,
  readPushStats,
  removeStoragePath,
} from "./testSupport";
import type {
  PushNotificationData,
  StoredNativeSubscription,
  StoredSubscription,
} from "./types";
import * as transport from "./webPushTransport";

const vapidKeys = webpush.generateVAPIDKeys();
const firebaseServiceAccountJson = JSON.stringify({
  project_id: "linky-test",
  client_email: "push@linky-test.iam.gserviceaccount.com",
  private_key: generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString(),
});
const payloadData: PushNotificationData = {
  type: "nostr_inbox",
  outerEventId: "e".repeat(64),
  recipientPubkey: "a".repeat(64),
  recipientNpub: "npub1test",
  createdAt: 1_700_000_000,
};
const nativeSubscription: StoredNativeSubscription = {
  id: 1,
  platform: "android",
  token: "fcm-token",
};

function webSubscription(): StoredSubscription {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    id: 1,
    endpoint: "https://push.example.test/send",
    expirationTime: null,
    keys: {
      p256dh: ecdh.getPublicKey().toString("base64url"),
      auth: randomBytes(16).toString("base64url"),
    },
  };
}

async function withService(
  run: (
    service: PushDeliveryService,
    storagePath: string,
    storage: PushStorage,
  ) => Promise<void>,
  expoAccessToken: string | null = null,
): Promise<void> {
  const storagePath = createStoragePath("linky-push-delivery-");
  const storage = new PushStorage(storagePath);
  const service = new PushDeliveryService({
    firebaseServiceAccountJson,
    expoAccessToken,
    vapidSubject: "mailto:test@example.test",
    vapidPublicKey: vapidKeys.publicKey,
    vapidPrivateKey: vapidKeys.privateKey,
    storage,
  });
  try {
    await run(service, storagePath, storage);
  } finally {
    storage.close();
    removeStoragePath(storagePath);
  }
}

describe("PushDeliveryService delivery counts", () => {
  it("counts web deliveries the provider accepts and refuses", async () => {
    const send = spyOn(transport, "sendWebPushRequest");
    await withService(async (service, storagePath) => {
      send.mockResolvedValueOnce();
      await service.deliverWeb(webSubscription(), payloadData);

      send.mockRejectedValueOnce(
        new transport.PushResponseError(500, "unavailable"),
      );
      await expect(
        service.deliverWeb(webSubscription(), payloadData),
      ).rejects.toThrow("HTTP 500");

      expect(readPushStats(storagePath)).toEqual({ sent: 1, failed: 1 });
    }).finally(() => send.mockRestore());
  });

  it("counts native deliveries FCM accepts and refuses", async () => {
    const send = spyOn(firebaseMessaging.Messaging.prototype, "send");
    await withService(async (service, storagePath) => {
      send.mockResolvedValueOnce("message-id");
      await service.deliverNative(nativeSubscription, payloadData);

      send.mockRejectedValueOnce(new Error("unavailable"));
      await expect(
        service.deliverNative(nativeSubscription, payloadData),
      ).rejects.toThrow("unavailable");

      expect(readPushStats(storagePath)).toEqual({ sent: 1, failed: 1 });
    }).finally(() => send.mockRestore());
  });
});

const expoToken = "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]";
const reminderData: PushNotificationData = {
  type: "recurring_reminder",
  recipientPubkey: "a".repeat(64),
  recipientNpub: "npub1test",
  notifyAtSec: 1_700_000_060,
};

function registerExpo(storage: PushStorage): StoredNativeSubscription {
  storage.registerNativeSubscription({
    cleanupLegacySubscriptions: false,
    installationId: null,
    device: { platform: "expo", token: expoToken },
    recipientPubkeys: [payloadData.recipientPubkey],
    consumedChallengeNonces: [],
    maxPubkeysPerSubscription: 8,
    maxSubscriptionsPerPubkey: 16,
    nowMs: Date.now(),
  });
  const subscription = storage
    .getNativeSubscriptionsForPubkeys([payloadData.recipientPubkey])
    .get(payloadData.recipientPubkey)?.[0];
  if (!subscription) throw new Error("expo subscription not stored");
  return subscription;
}

function expoTicket(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ data }), { status });
}

function sentRequest(call: Parameters<typeof fetch> | undefined) {
  if (!call) throw new Error("fetch was not called");
  const [url, init] = call;
  const body: unknown = JSON.parse(String(init?.body));
  return { url, headers: new Headers(init?.headers), body };
}

describe("PushDeliveryService Expo delivery", () => {
  it("posts an inbox message to the Expo Push API without a bearer token by default", async () => {
    const fetchSpy = spyOn(globalThis, "fetch");
    await withService(async (service, storagePath, storage) => {
      const subscription = registerExpo(storage);
      fetchSpy.mockResolvedValueOnce(expoTicket({ status: "ok", id: "t" }));
      await service.deliverNative(subscription, payloadData);

      const sent = sentRequest(fetchSpy.mock.calls[0]);
      expect(sent.url).toBe("https://exp.host/--/api/v2/push/send");
      expect(sent.headers.get("authorization")).toBeNull();
      expect(sent.body).toEqual({
        to: expoToken,
        title: "Linky - npub1test",
        body: "Nová aktivita v Linky",
        sound: "default",
        priority: "high",
        ttl: 24 * 60 * 60,
        channelId: "linky_messages",
        data: {
          type: "nostr_inbox",
          route: "#contacts",
          outerEventId: payloadData.outerEventId,
          recipientPubkey: payloadData.recipientPubkey,
          recipientNpub: "npub1test",
          createdAt: 1_700_000_000,
        },
      });
      expect(readPushStats(storagePath)).toEqual({ sent: 1, failed: 0 });
    }).finally(() => fetchSpy.mockRestore());
  });

  it("posts a reminder with the access token as bearer", async () => {
    const fetchSpy = spyOn(globalThis, "fetch");
    await withService(async (service, _storagePath, storage) => {
      const subscription = registerExpo(storage);
      fetchSpy.mockResolvedValueOnce(expoTicket({ status: "ok", id: "t" }));
      await service.deliverNative(subscription, reminderData);

      const sent = sentRequest(fetchSpy.mock.calls[0]);
      expect(sent.headers.get("authorization")).toBe("Bearer expo-secret");
      expect(sent.body).toMatchObject({
        body: "Pravidelná platba je připravena. Otevřete Linky.",
        ttl: 60 * 60,
        data: {
          type: "recurring_reminder",
          route: "#wallet",
          recipientPubkey: reminderData.recipientPubkey,
          recipientNpub: "npub1test",
          notifyAtSec: 1_700_000_060,
        },
      });
    }, "expo-secret").finally(() => fetchSpy.mockRestore());
  });

  it("deletes the subscription when Expo reports DeviceNotRegistered", async () => {
    const fetchSpy = spyOn(globalThis, "fetch");
    await withService(async (service, storagePath, storage) => {
      const subscription = registerExpo(storage);
      fetchSpy.mockResolvedValueOnce(
        expoTicket({
          status: "error",
          message: "not registered",
          details: { error: "DeviceNotRegistered" },
        }),
      );
      await expect(
        service.deliverNative(subscription, payloadData),
      ).rejects.toThrow("DeviceNotRegistered");

      expect(
        storage.getNativeSubscriptionsForPubkeys([payloadData.recipientPubkey])
          .size,
      ).toBe(0);
      expect(readPushStats(storagePath)).toEqual({ sent: 0, failed: 1 });
    }).finally(() => fetchSpy.mockRestore());
  });

  it("keeps the subscription on transient failures", async () => {
    const fetchSpy = spyOn(globalThis, "fetch");
    await withService(async (service, storagePath, storage) => {
      const subscription = registerExpo(storage);
      fetchSpy.mockResolvedValueOnce(
        expoTicket({
          status: "error",
          details: { error: "MessageRateExceeded" },
        }),
      );
      fetchSpy.mockResolvedValueOnce(
        expoTicket({ status: "error", details: { error: expoToken } }),
      );
      fetchSpy.mockResolvedValueOnce(new Response("busy", { status: 503 }));
      fetchSpy.mockRejectedValueOnce(new Error("timed out"));
      for (const reason of [
        "MessageRateExceeded",
        "ticket_error",
        "http_503",
        "timed out",
      ]) {
        await expect(
          service.deliverNative(subscription, payloadData),
        ).rejects.toThrow(reason);
      }

      expect(
        storage.getNativeSubscriptionsForPubkeys([payloadData.recipientPubkey])
          .size,
      ).toBe(1);
      expect(readPushStats(storagePath)).toEqual({ sent: 0, failed: 4 });
    }).finally(() => fetchSpy.mockRestore());
  });
});
