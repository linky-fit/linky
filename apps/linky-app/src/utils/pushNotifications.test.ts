// @vitest-environment jsdom
import { getPublicKey, nip19 } from "nostr-tools";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import {
  registerPushNotifications,
  unregisterPushNotifications,
} from "./pushNotifications";

const runtimeMocks = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => false),
}));

const nativePushMocks = vi.hoisted(() => ({
  unregister: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../platform/runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../platform/runtime")>();
  return {
    ...actual,
    isNativePlatform: runtimeMocks.isNativePlatform,
  };
});

vi.mock("@capacitor/push-notifications", () => ({
  PushNotifications: nativePushMocks,
}));

vi.mock("@linky-fit/linky/platform/pushDebugLog.web", () => ({
  appendPushDebugLog: vi.fn(),
}));

const SECRET_KEY = createSecretKey(7);
const NSEC = nip19.nsecEncode(SECRET_KEY);
const PUBKEY = getPublicKey(SECRET_KEY);
const VAPID_KEY = "AQID";

interface RecordedRequest {
  body: unknown;
  url: string;
}

let originalServiceWorkerDescriptor: PropertyDescriptor | undefined;
let recordedRequests: RecordedRequest[];
let subscribeSucceeds: boolean;

const isRecord = (
  value: unknown,
): value is Record<string | number | symbol, unknown> =>
  typeof value === "object" && value !== null;

const parseBody = (body: BodyInit | null | undefined): unknown => {
  if (typeof body !== "string") return null;
  return JSON.parse(body);
};

const readRequestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
};

const getSubscribeRequests = (): RecordedRequest[] =>
  recordedRequests.filter(({ url }) => url.endsWith("/subscribe"));

const readField = (value: unknown, field: string): unknown =>
  isRecord(value) ? value[field] : undefined;

beforeEach(() => {
  localStorage.clear();
  originalServiceWorkerDescriptor = Object.getOwnPropertyDescriptor(
    navigator,
    "serviceWorker",
  );
  recordedRequests = [];
  subscribeSucceeds = true;
  runtimeMocks.isNativePlatform.mockReturnValue(false);
  nativePushMocks.unregister.mockResolvedValue(undefined);

  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = readRequestUrl(input);
      const body = parseBody(init?.body);
      recordedRequests.push({ body, url });

      if (url.endsWith("/vapid-public-key")) {
        return Response.json({ vapidPublicKey: VAPID_KEY });
      }
      if (url.endsWith("/auth/challenge")) {
        const requestedAction = readField(body, "action");
        const action =
          requestedAction === "unsubscribe" ? "unsubscribe" : "subscribe";
        return Response.json({
          action,
          challenge: `challenge-${action}`,
          expiresAt: Date.now() + 60_000,
          pubkey: PUBKEY,
        });
      }
      if (url.endsWith("/subscribe")) {
        return new Response(subscribeSucceeds ? "" : "registration failed", {
          status: subscribeSucceeds ? 200 : 500,
        });
      }
      if (url.endsWith("/unsubscribe")) {
        return new Response("", { status: 200 });
      }
      return new Response("", { status: 404 });
    },
  );
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (originalServiceWorkerDescriptor) {
    Object.defineProperty(
      navigator,
      "serviceWorker",
      originalServiceWorkerDescriptor,
    );
  } else {
    Reflect.deleteProperty(navigator, "serviceWorker");
  }
});

describe("unregisterPushNotifications native lifecycle", () => {
  it("succeeds locally when no server-side token was stored", async () => {
    runtimeMocks.isNativePlatform.mockReturnValue(true);

    await expect(unregisterPushNotifications(NSEC)).resolves.toBe(true);

    expect(nativePushMocks.unregister).toHaveBeenCalledOnce();
    expect(
      recordedRequests.some(({ url }) => url.endsWith("/native/unsubscribe")),
    ).toBe(false);
    expect(localStorage.getItem("linky.push_notifications_disabled")).toBe("1");
  });
});

describe("native UnifiedPush lifecycle", () => {
  const registerUnifiedPush = vi.fn();
  const unregisterUnifiedPush = vi.fn();

  const installUnifiedPushBridge = (detail: Record<string, string>) => {
    registerUnifiedPush.mockImplementation(() => {
      window.dispatchEvent(
        new CustomEvent("linky-native-unifiedpush", { detail }),
      );
    });
    vi.stubGlobal("LinkyNativeNotifications", {
      areSupported: () => true,
      getPermissionState: () => "granted",
      getPushTransport: () => "unifiedpush",
      registerUnifiedPush,
      requestPermission: vi.fn(),
      unregisterUnifiedPush,
    });
  };

  beforeEach(() => {
    runtimeMocks.isNativePlatform.mockReturnValue(true);
    registerUnifiedPush.mockReset();
    unregisterUnifiedPush.mockReset();
  });

  it("subscribes the distributor's endpoint as a Web Push subscription", async () => {
    installUnifiedPushBridge({
      status: "endpoint",
      endpoint: "https://ntfy.example/upAbc?up=1",
      p256dh: "p256dh-key",
      auth: "auth-secret",
    });

    await expect(registerPushNotifications(NSEC)).resolves.toEqual({
      success: true,
    });

    expect(registerUnifiedPush).toHaveBeenCalledWith(VAPID_KEY);
    expect(readField(getSubscribeRequests()[0]?.body, "subscription")).toEqual({
      endpoint: "https://ntfy.example/upAbc?up=1",
      expirationTime: null,
      keys: { p256dh: "p256dh-key", auth: "auth-secret" },
    });
    expect(localStorage.getItem("linky.push_subscription_endpoint")).toBe(
      "https://ntfy.example/upAbc?up=1",
    );
  });

  it("drops the FCM token left from when the device had Play Services", async () => {
    localStorage.setItem("linky.push_native_token", "old-fcm-token");
    localStorage.setItem("linky.push_native_pubkey", PUBKEY);
    installUnifiedPushBridge({
      status: "endpoint",
      endpoint: "https://ntfy.example/upAbc?up=1",
      p256dh: "p256dh-key",
      auth: "auth-secret",
    });

    await registerPushNotifications(NSEC);

    expect(
      recordedRequests.some(
        ({ body, url }) =>
          url.endsWith("/native/unsubscribe") &&
          readField(body, "token") === "old-fcm-token",
      ),
    ).toBe(true);
    expect(localStorage.getItem("linky.push_native_token")).toBeNull();
  });

  it("reports a missing distributor without contacting the push service", async () => {
    installUnifiedPushBridge({ status: "failed", reason: "NO_DISTRIBUTOR" });

    const result = await registerPushNotifications(NSEC);

    expect(result).toMatchObject({
      success: false,
      reason: "no_push_distributor",
    });
    expect(getSubscribeRequests()).toHaveLength(0);
  });

  it("unsubscribes the stored endpoint and leaves the distributor", async () => {
    localStorage.setItem(
      "linky.push_subscription_endpoint",
      "https://ntfy.example/upAbc?up=1",
    );
    localStorage.setItem("linky.push_subscription_pubkey", PUBKEY);
    installUnifiedPushBridge({ status: "failed", reason: "unused" });

    await expect(unregisterPushNotifications(NSEC)).resolves.toBe(true);

    expect(
      recordedRequests.some(
        ({ body, url }) =>
          url.endsWith("/unsubscribe") &&
          !url.endsWith("/native/unsubscribe") &&
          readField(body, "endpoint") === "https://ntfy.example/upAbc?up=1",
      ),
    ).toBe(true);
    expect(unregisterUnifiedPush).toHaveBeenCalledOnce();
    expect(localStorage.getItem("linky.push_subscription_endpoint")).toBeNull();
  });
});
