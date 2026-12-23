import { installDistribution } from "@linky-fit/linky-core/platform/features";
import { encodeNsec, voiceWake } from "@linky-fit/linkstr";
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
  /** Firebase's or APNs' answer to the token request. */
  deviceToken: () => Promise<string>;
  /** Holds back Expo's answer to the token request. */
  expoAnswer: Promise<void>;
  readonly exchanged: Array<{ type: string; data: string } | undefined>;
  taskRegistered: boolean;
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
    deviceToken: async () => "device-token",
    expoAnswer: Promise.resolve(),
    exchanged: new Array<{ type: string; data: string } | undefined>(),
    taskRegistered: true,
    channels: new Array<{ id: string; importance: number }>(),
    scheduled: new Array<Record<string, unknown>>(),
    events: new Array<{ tag: string; payload: unknown }>(),
  }),
);

const registration = vi.hoisted(() => ({
  token: vi.fn<() => Promise<string | null>>(async () => null),
  context: vi.fn<() => Promise<Record<string, unknown> | null>>(
    async () => null,
  ),
}));
vi.mock("../calls/voiceModule.native", () => ({
  voice: { token: registration.token },
}));
vi.mock("./notificationContextFile.native", () => ({
  readNotificationContext: registration.context,
}));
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
vi.mock("expo-application", () => ({
  applicationId: "fit.linky.expo.dev",
  getIosPushNotificationServiceEnvironmentAsync: async () => "development",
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
  getDevicePushTokenAsync: async () => ({
    type: phone.os,
    data: await phone.deviceToken(),
  }),
  getExpoPushTokenAsync: async ({
    projectId,
    devicePushToken,
  }: {
    projectId: string;
    devicePushToken?: { type: string; data: string };
  }) => {
    phone.exchanged.push(devicePushToken);
    await phone.expoAnswer;
    if (phone.token instanceof Error) throw phone.token;
    return { type: "expo", data: `${phone.token}@${projectId}` };
  },
  scheduleNotificationAsync: async (request: Record<string, unknown>) =>
    void phone.scheduled.push(request),
  setNotificationHandler: () => {},
}));
vi.mock("expo-task-manager", () => ({
  isTaskRegisteredAsync: async () => phone.taskRegistered,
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
  nativePushOps,
  refreshNativePush,
  registerNativePushNotifications,
} from "./nativePush.native";

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null
    ? Object.fromEntries(Object.entries(value))
    : {};

const { pubkey: PUBKEY, secretKey } = makeIdentity();
const NSEC = encodeNsec(secretKey);

const items = phone.items;
let requests: Array<{ path: string; body: Record<string, unknown> }>;

beforeEach(() => {
  installDistribution("android");
  items.clear();
  phone.os = "android";
  phone.appState = "active";
  phone.permission = { granted: true, canAskAgain: true };
  phone.requestedPermission = { granted: true, canAskAgain: true };
  phone.token = "ExponentPushToken[first]";
  phone.deviceToken = async () => "device-token";
  phone.expoAnswer = Promise.resolve();
  phone.exchanged.length = 0;
  phone.channels.length = 0;
  phone.scheduled.length = 0;
  phone.events.length = 0;
  requests = [];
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
      return new Response("");
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

const calls = (path: string) =>
  requests.filter((request) => request.path === path).map(({ body }) => body);

describe("registerNativePushNotifications", () => {
  it("replaces a stale call registration with ordinary notifications on TestFlight", async () => {
    phone.os = "ios";
    installDistribution("testFlight");
    registration.token.mockClear();
    registration.context.mockClear();
    await registerNativePushNotifications(NSEC);
    expect(calls("/native/subscribe")[0]?.device).toEqual({
      platform: "expo",
      token: "ExponentPushToken[first]@project-1",
    });
    expect(registration.token).not.toHaveBeenCalled();
    expect(registration.context).not.toHaveBeenCalled();
  });

  it("registers directional wake digests only for saved unblocked peers", async () => {
    installDistribution("iosMarketplace");
    const friend = makeIdentity();
    const blocked = makeIdentity();
    phone.os = "ios";
    registration.token.mockResolvedValueOnce("a".repeat(64));
    registration.context.mockResolvedValueOnce({
      recipientPubkey: PUBKEY,
      acceptCalls: true,
      blockedPubkeys: [blocked.pubkey],
      contactNames: { [friend.pubkey]: "Robin", [blocked.pubkey]: "Alex" },
    });
    await registerNativePushNotifications(NSEC);
    const expected = voiceWake(friend.secretKey, PUBKEY, PUBKEY);
    expect(asRecord(calls("/native/subscribe")[0]?.device).calls).toEqual({
      voipToken: "a".repeat(64),
      apns: { bundle: "fit.linky.expo.dev", sandbox: true },
      digests: [expected.digest],
    });
    expect(JSON.stringify(requests)).not.toContain(expected.key);
  });
  it("omits wake registration when incoming calls are off", async () => {
    registration.context.mockResolvedValueOnce({
      recipientPubkey: PUBKEY,
      blockedPubkeys: [],
      contactNames: { [makeIdentity().pubkey]: "Robin" },
    });
    await registerNativePushNotifications(NSEC);
    expect(
      asRecord(calls("/native/subscribe")[0]?.device).calls,
    ).toBeUndefined();
  });
  it("refreshes a rotated VoIP token even during registration", async () => {
    phone.os = "ios";
    registration.token
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce("b".repeat(64));
    registration.context.mockResolvedValueOnce({
      recipientPubkey: PUBKEY,
      acceptCalls: true,
      blockedPubkeys: [],
      contactNames: {},
    });
    await Promise.all([
      registerNativePushNotifications(NSEC),
      refreshNativePush(NSEC),
    ]);
    const requests = calls("/native/subscribe");
    expect(requests).toHaveLength(2);
    expect(asRecord(requests[1]?.device).calls).toMatchObject({
      voipToken: "b".repeat(64),
    });
  });
  it("creates the Android channel and registers the Expo token for the identity", async () => {
    expect(await registerNativePushNotifications(NSEC)).toEqual({
      success: true,
    });

    expect(phone.channels).toEqual([{ id: "linky_messages", importance: 4 }]);
    expect(phone.exchanged).toEqual([
      { type: "android", data: "device-token" },
    ]);
    const [subscribe] = calls("/native/subscribe");
    expect(subscribe).toMatchObject({
      cleanupLegacySubscriptions: true,
      installationId: items.get("linky.push_installation_id"),
      device: {
        platform: "expo",
        token: "ExponentPushToken[first]@project-1",
        dataOnly: true,
      },
      recipientPubkeys: [PUBKEY],
    });
    expect(subscribe?.proofs).toEqual([
      expect.objectContaining({ pubkey: PUBKEY }),
    ]);
    await expect(
      nativePushOps.hasNativePushRegistrationForIdentity?.(NSEC),
    ).resolves.toBe(true);
  });

  it.each([
    "java.io.IOException: TIMEOUT",
    "java.io.IOException: MISSING_INSTANCEID_SERVICE",
  ])(
    "reports push as unavailable when Firebase fails with %s",
    async (detail) => {
      phone.deviceToken = () => Promise.reject(new Error(detail));
      expect(await registerNativePushNotifications(NSEC)).toEqual({
        success: false,
        reason: "push_unavailable",
        error: `No push token on this device: ${detail}`,
      });
    },
  );

  it("does not blame the phone when the token request fails for another reason", async () => {
    phone.deviceToken = () =>
      Promise.reject(new Error("java.io.IOException: SERVICE_NOT_AVAILABLE"));
    expect(await registerNativePushNotifications(NSEC)).not.toHaveProperty(
      "reason",
    );
    phone.deviceToken = async () => "device-token";
    phone.token = new Error("Expo answered TIMEOUT");
    expect(await registerNativePushNotifications(NSEC)).not.toHaveProperty(
      "reason",
    );
  });

  it.each([
    { os: "android", reason: { reason: "push_unavailable" } },
    { os: "ios", reason: {} },
  ] as const)(
    "gives up on a silent token request on $os and drops the late token",
    async ({ os, reason }) => {
      vi.useFakeTimers();
      try {
        phone.os = os;
        let answer: (token: string) => void = () => {};
        phone.deviceToken = () =>
          new Promise((resolve) => {
            answer = resolve;
          });
        const registered = registerNativePushNotifications(NSEC);
        await vi.advanceTimersByTimeAsync(15_000);
        expect(await registered).toEqual({
          success: false,
          error:
            "No push token on this device: TIMEOUT waiting for the push token",
          ...reason,
        });

        answer("late-device-token");
        await vi.advanceTimersByTimeAsync(0);
        expect(requests).toEqual([]);
        await expect(
          nativePushOps.hasNativePushRegistrationForIdentity?.(NSEC),
        ).resolves.toBe(false);
      } finally {
        vi.useRealTimers();
      }

      phone.deviceToken = async () => "device-token";
      expect(await registerNativePushNotifications(NSEC)).toEqual({
        success: true,
      });
    },
  );

  it("gives up on a silent Expo without blaming the phone and drops the late token", async () => {
    vi.useFakeTimers();
    try {
      let answer = () => {};
      phone.expoAnswer = new Promise((resolve) => {
        answer = resolve;
      });
      const registered = registerNativePushNotifications(NSEC);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(await registered).toEqual({
        success: false,
        error:
          "No push token on this device: TIMEOUT waiting for the push token",
      });

      answer();
      await vi.advanceTimersByTimeAsync(0);
      expect(requests).toEqual([]);
      await expect(
        nativePushOps.hasNativePushRegistrationForIdentity?.(NSEC),
      ).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps visible pushes on Android until the task that shows data-only ones is registered", async () => {
    phone.taskRegistered = false;
    try {
      await registerNativePushNotifications(NSEC);
      expect(calls("/native/subscribe")[0]?.device).not.toHaveProperty(
        "dataOnly",
      );
    } finally {
      phone.taskRegistered = true;
    }
  });

  it("leaves an iPhone's pushes to carry their copy for its notification service extension", async () => {
    phone.os = "ios";
    try {
      await registerNativePushNotifications(NSEC);
      expect(calls("/native/subscribe")[0]?.device).toEqual({
        platform: "expo",
        token: "ExponentPushToken[first]@project-1",
      });
    } finally {
      phone.os = "android";
    }
  });
});
