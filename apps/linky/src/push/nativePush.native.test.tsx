import { installDistribution } from "@linky-fit/linky-core/platform/features";
import { encodeNsec, voiceWake } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SERVER = "https://push.example";

interface Phone {
  readonly items: Map<string, string>;
  os: "android" | "ios";
  readonly exchanged: Array<{ type: string; data: string } | undefined>;
  readonly channels: Array<{ id: string; importance: number }>;
}

/** The phone: its storage, notification permission, push token and app state. */
const phone = vi.hoisted(
  (): Phone => ({
    items: new Map<string, string>(),
    os: "android",
    exchanged: new Array<{ type: string; data: string } | undefined>(),
    channels: new Array<{ id: string; importance: number }>(),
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
  AppState: { currentState: "active" },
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
  getPermissionsAsync: async () => ({ granted: true }),
  getDevicePushTokenAsync: async () => ({
    type: phone.os,
    data: "device-token",
  }),
  getExpoPushTokenAsync: async ({
    projectId,
    devicePushToken,
  }: {
    projectId: string;
    devicePushToken?: { type: string; data: string };
  }) => {
    phone.exchanged.push(devicePushToken);
    return { type: "expo", data: `ExponentPushToken[first]@${projectId}` };
  },
  setNotificationHandler: () => {},
}));
vi.mock("expo-task-manager", () => ({
  isTaskRegisteredAsync: async () => true,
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
  reportAppLog: () => {},
}));

import {
  nativePushOps,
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
  phone.exchanged.length = 0;
  phone.channels.length = 0;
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
});
