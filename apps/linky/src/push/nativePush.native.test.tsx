import { encodeNsec } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SERVER = "https://push.example";

interface Phone {
  readonly items: Map<string, string>;
  os: "android" | "ios";
  appState: string;
  permission: {
    granted: boolean;
    canAskAgain: boolean;
    ios?: { status: number };
  };
  requestedPermission: { granted: boolean; canAskAgain: boolean };
  token: string | Error;
  readonly channels: Array<{ id: string; importance: number }>;
  readonly scheduled: Array<Record<string, unknown>>;
  readonly events: Array<{ tag: string; payload: unknown }>;
}

/** The phone: its storage, notification permission, push token and app state. */
const phone = vi.hoisted(
  (): Phone => ({
    items: new Map<string, string>(),
    os: "android",
    appState: "active",
    permission: { granted: true, canAskAgain: true },
    requestedPermission: { granted: true, canAskAgain: true },
    token: "ExponentPushToken[first]",
    channels: new Array<{ id: string; importance: number }>(),
    scheduled: new Array<Record<string, unknown>>(),
    events: new Array<{ tag: string; payload: unknown }>(),
  }),
);

vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return phone.appState;
    },
  },
  Platform: {
    get OS() {
      return phone.os;
    },
  },
}));
vi.mock("expo-constants", () => ({
  default: { expoConfig: { extra: { eas: { projectId: "project-1" } } } },
}));
vi.mock("expo-notifications", () => ({
  AndroidImportance: { HIGH: 4 },
  IosAuthorizationStatus: { PROVISIONAL: 3 },
  setNotificationChannelAsync: async (
    id: string,
    { importance }: { importance: number },
  ) => void phone.channels.push({ id, importance }),
  getPermissionsAsync: async () => phone.permission,
  requestPermissionsAsync: async () => phone.requestedPermission,
  getExpoPushTokenAsync: async ({ projectId }: { projectId: string }) => {
    if (phone.token instanceof Error) throw phone.token;
    return { type: "expo", data: `${phone.token}@${projectId}` };
  },
  scheduleNotificationAsync: async (request: Record<string, unknown>) =>
    void phone.scheduled.push(request),
  setNotificationHandler: () => {},
}));
vi.mock("../platform/config", () => ({
  pushServerUrl: "https://push.example",
}));
vi.mock("../platform/deviceStorage.native", () => ({
  deviceKv: {
    getItem: (key: string) => phone.items.get(key) ?? null,
    setItem: (key: string, value: string) => void phone.items.set(key, value),
    removeItem: (key: string) => void phone.items.delete(key),
  },
}));
vi.mock("@linky-fit/linky-core/inspector/inspector", () => ({
  getInspectorEmissionEnabled: () => true,
}));
vi.mock("@linky-fit/linky-core/inspector/appLog", () => ({
  reportAppLog: (row: { tag: string; payload: unknown }) =>
    void phone.events.push(row),
}));

import {
  forgetNativePushRegistration,
  mayRegisterOnItsOwn,
  nativePushOps,
  notificationBehavior,
  registerNativePushNotifications,
  requestNotificationPermission,
  unregisterNativePushNotifications,
} from "./nativePush.native";
import { useLocalNotification } from "./useLocalNotification.native";

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null
    ? Object.fromEntries(Object.entries(value))
    : {};

const { pubkey: PUBKEY, secretKey } = makeIdentity();
const NSEC = encodeNsec(secretKey);

const items = phone.items;
let requests: Array<{ path: string; body: Record<string, unknown> }>;
let failing: Set<string>;

beforeEach(() => {
  items.clear();
  phone.os = "android";
  phone.appState = "active";
  phone.permission = { granted: true, canAskAgain: true };
  phone.requestedPermission = { granted: true, canAskAgain: true };
  phone.token = "ExponentPushToken[first]";
  phone.channels.length = 0;
  phone.scheduled.length = 0;
  phone.events.length = 0;
  requests = [];
  failing = new Set();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const path = url.slice(SERVER.length);
      const body = asRecord(JSON.parse(String(init.body)));
      requests.push({ path, body });
      if (path === "/auth/challenge")
        return Response.json({
          action: body.action,
          challenge: `challenge-${String(body.action)}`,
          expiresAt: Date.now() + 60_000,
          pubkey: PUBKEY,
        });
      return new Response(failing.has(path) ? "refused" : "", {
        status: failing.has(path) ? 503 : 200,
      });
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

const calls = (path: string) =>
  requests.filter((request) => request.path === path).map(({ body }) => body);

describe("registerNativePushNotifications", () => {
  it("creates the Android channel and registers the Expo token for the identity", async () => {
    expect(await registerNativePushNotifications(NSEC)).toEqual({
      success: true,
    });

    expect(phone.channels).toEqual([{ id: "linky_messages", importance: 4 }]);
    const [subscribe] = calls("/native/subscribe");
    expect(subscribe).toMatchObject({
      cleanupLegacySubscriptions: true,
      installationId: items.get("linky.push_installation_id"),
      device: { platform: "expo", token: "ExponentPushToken[first]@project-1" },
      recipientPubkeys: [PUBKEY],
    });
    expect(subscribe?.proofs).toEqual([
      expect.objectContaining({ pubkey: PUBKEY }),
    ]);
    await expect(
      nativePushOps.hasNativePushRegistrationForIdentity?.(NSEC),
    ).resolves.toBe(true);
    expect(phone.events).toEqual([
      expect.objectContaining({
        tag: "push.nativeRegistered",
        payload: { platform: "android" },
      }),
    ]);
  });

  it("re-registers a rotated token under the same installation id, which the server replaces in place", async () => {
    await registerNativePushNotifications(NSEC);
    const installationId = items.get("linky.push_installation_id");
    phone.token = "ExponentPushToken[second]";
    await registerNativePushNotifications(NSEC);

    expect(calls("/native/unsubscribe")).toEqual([]);
    expect(calls("/native/subscribe").at(-1)).toMatchObject({
      installationId,
      device: { token: "ExponentPushToken[second]@project-1" },
    });
    expect(items.get("linky.push_native_token")).toBe(
      "ExponentPushToken[second]@project-1",
    );
  });

  it("joins a registration that is still running", async () => {
    await Promise.all([
      registerNativePushNotifications(NSEC),
      registerNativePushNotifications(NSEC),
    ]);

    expect(calls("/native/subscribe")).toHaveLength(1);
  });

  it.each([
    [
      "without the permission",
      () => {
        phone.permission = {
          granted: false,
          canAskAgain: true,
        };
      },
      "Notification permission not granted",
    ],
    [
      "without a token (a simulator, no Play Services)",
      () => {
        phone.token = new Error("SERVICE_NOT_AVAILABLE");
      },
      "No push token on this device: SERVICE_NOT_AVAILABLE",
    ],
    [
      "when the server refuses",
      () => failing.add("/native/subscribe"),
      "HTTP 503: refused",
    ],
  ])(
    "fails %s, stores nothing and reports the error",
    async (_, arrange, error) => {
      arrange();

      expect(await registerNativePushNotifications(NSEC)).toEqual({
        success: false,
        error,
      });
      expect(items.has("linky.push_native_token")).toBe(false);
      expect(phone.events[0]?.payload).toEqual({ platform: "android", error });
    },
  );

  it("counts an iOS provisional authorisation as granted", async () => {
    phone.os = "ios";
    phone.permission = {
      granted: false,
      canAskAgain: true,
      ios: { status: 3 },
    };

    expect((await registerNativePushNotifications(NSEC)).success).toBe(true);
    expect(phone.channels).toEqual([]);
  });
});

describe("requestNotificationPermission", () => {
  it("asks only while the system lets the app ask", async () => {
    phone.permission = { granted: false, canAskAgain: false };
    expect(await requestNotificationPermission()).toBe(false);

    phone.permission = { granted: false, canAskAgain: true };
    expect(await requestNotificationPermission()).toBe(true);
  });
});

describe("unregistering", () => {
  it("turns notifications off, forgets the token on the server and on the phone", async () => {
    await registerNativePushNotifications(NSEC);

    expect(await unregisterNativePushNotifications(NSEC)).toBe(true);
    expect(nativePushOps.arePushNotificationsDisabledByUser()).toBe(true);
    expect(calls("/native/unsubscribe")).toEqual([
      expect.objectContaining({ token: "ExponentPushToken[first]@project-1" }),
    ]);
    expect(items.has("linky.push_native_token")).toBe(false);
    expect(phone.events.at(-1)).toMatchObject({
      tag: "push.nativeUnregistered",
      payload: { removed: true, hadToken: true },
    });
  });

  it("keeps the token for a retry when the server cannot forget it", async () => {
    await registerNativePushNotifications(NSEC);
    failing.add("/native/unsubscribe");

    expect(await unregisterNativePushNotifications(NSEC)).toBe(false);
    expect(items.get("linky.push_native_token")).toBe(
      "ExponentPushToken[first]@project-1",
    );
    expect(nativePushOps.arePushNotificationsDisabledByUser()).toBe(false);
  });

  it("forgets the token of a registration still running when notifications are turned off, and lets nothing register meanwhile", async () => {
    const registered = registerNativePushNotifications(NSEC);

    const unregistered = unregisterNativePushNotifications(NSEC);
    expect(mayRegisterOnItsOwn()).toBe(false);
    expect(await unregistered).toBe(true);
    await registered;
    expect(calls("/native/unsubscribe")).toEqual([
      expect.objectContaining({ token: "ExponentPushToken[first]@project-1" }),
    ]);
    expect(items.has("linky.push_native_token")).toBe(false);
  });

  it("forgets the registration on sign-out, stops later registrations until the restart, and gives up offline in time", async () => {
    await registerNativePushNotifications(NSEC);
    await forgetNativePushRegistration(NSEC);
    expect(calls("/native/unsubscribe")).toHaveLength(1);
    expect(nativePushOps.arePushNotificationsDisabledByUser()).toBe(false);
    expect(mayRegisterOnItsOwn()).toBe(false);

    await registerNativePushNotifications(NSEC);
    vi.useFakeTimers();
    vi.stubGlobal("fetch", () => new Promise<never>(() => {}));
    const forgotten = forgetNativePushRegistration(NSEC);
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(forgotten).resolves.toBeUndefined();
    vi.useRealTimers();
  });
});

describe("notificationBehavior", () => {
  it("keeps a message push silent in the foreground, where the app shows it", () => {
    expect(notificationBehavior({ type: "nostr_inbox" })).toEqual({
      shouldShowBanner: false,
      shouldShowList: false,
      shouldPlaySound: false,
      shouldSetBadge: false,
    });
  });

  it.each([
    ["a reminder in the foreground", "active", { type: "recurring_reminder" }],
    ["a local notification", "active", {}],
    ["a message in the background", "background", { type: "nostr_inbox" }],
  ])("shows %s", (_, appState, data) => {
    phone.appState = appState;
    expect(notificationBehavior(data)).toMatchObject({
      shouldShowBanner: true,
      shouldShowList: true,
    });
  });
});

describe("useLocalNotification", () => {
  const notify = useLocalNotification();

  it("shows nothing in the foreground, without the permission, or with notifications turned off", async () => {
    await notify("Alice", "Hi");
    phone.appState = "background";
    items.set("linky.push_notifications_disabled", "1");
    await notify("Alice", "Hi");
    items.clear();
    phone.permission = { granted: false, canAskAgain: true };
    await notify("Alice", "Hi");

    expect(phone.scheduled).toEqual([]);
  });

  it("shows at once on the messages channel in the background, replacing one with the same tag", async () => {
    phone.appState = "background";
    await notify("Alice", "Hi", "chat-alice");
    await notify("Wallet", "Received");

    expect(phone.scheduled).toEqual([
      {
        identifier: "chat-alice",
        content: { title: "Alice", body: "Hi" },
        trigger: { channelId: "linky_messages" },
      },
      {
        content: { title: "Wallet", body: "Received" },
        trigger: { channelId: "linky_messages" },
      },
    ]);
  });
});
