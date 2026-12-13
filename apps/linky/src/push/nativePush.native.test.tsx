import {
  decodeWrapForIdentity,
  encodeNpub,
  encodeNsec,
  verifyPushOwnershipProof,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import { Result } from "effect";
import { wrapEvent } from "nostr-tools/nip59";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SERVER = "https://push.example";
const WRAP_ID = "a".repeat(64);
const phone = vi.hoisted(
  (): {
    items: Map<string, string>;
    os: "android" | "ios";
    appState: string;
    taskRegistered: boolean;
    nsec: string | null;
    context: unknown;
    fetched: unknown;
    channels: Array<{ id: string; importance: number }>;
    scheduled: Array<Record<string, unknown>>;
    task: ((body: { data: unknown }) => Promise<void>) | null;
  } => ({
    items: new Map(),
    os: "android",
    appState: "background",
    taskRegistered: true,
    nsec: null,
    context: null,
    fetched: null,
    channels: [],
    scheduled: [],
    task: null,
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
  default: { expoConfig: { extra: { eas: { projectId: "p1" } } } },
}));
vi.mock("expo-notifications", () => ({
  AndroidImportance: { HIGH: 4 },
  IosAuthorizationStatus: { PROVISIONAL: 3 },
  setNotificationChannelAsync: async (
    id: string,
    { importance }: { importance: number },
  ) => void phone.channels.push({ id, importance }),
  getPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
  requestPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
  getExpoPushTokenAsync: async ({ projectId }: { projectId: string }) => ({
    type: "expo",
    data: `Tok@${projectId}`,
  }),
  setNotificationHandler: () => {},
  registerTaskAsync: async () => null,
  scheduleNotificationAsync: async (req: Record<string, unknown>) =>
    void phone.scheduled.push(req),
}));
vi.mock("expo-task-manager", () => ({
  isTaskRegisteredAsync: async () => phone.taskRegistered,
  defineTask: (_n: string, t: (body: { data: unknown }) => Promise<void>) => {
    phone.task = t;
  },
}));
vi.mock("../platform/config", () => ({
  pushServerUrl: "https://push.example",
  appConfig: { nostrRelays: { allowInsecureLocalhostRelays: false } },
}));
vi.mock("../platform/deviceLanguage", () => ({ deviceLanguage: () => "en" }));
vi.mock("../platform/deviceStorage.native", () => ({
  deviceKv: {
    getItem: (k: string) => phone.items.get(k) ?? null,
    setItem: (k: string, v: string) => void phone.items.set(k, v),
    removeItem: (k: string) => void phone.items.delete(k),
  },
}));
vi.mock("../platform/secretStore.native", () => ({
  deviceSecretStore: { read: async () => phone.nsec },
}));
vi.mock("./notificationContextFile.native", () => ({
  readNotificationContext: async () => phone.context,
}));
vi.mock("@linky-fit/linkstr", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linkstr")>()),
  runLinkstr: async () => phone.fetched,
}));
vi.mock("@linky-fit/linky-core/inspector/inspector", () => ({
  getInspectorEmissionEnabled: () => false,
}));

import {
  nativePushOps,
  registerNativePushNotifications,
} from "./nativePush.native";
import "./notificationService/entry";
import { installTextCodec } from "./notificationService/textCodec";
import { contactNamesOf, type NotificationContext } from "./pushedNotification";
import { startPushedNotificationTask } from "./pushedNotificationTask.native";
import { unregisterOnServer } from "./pushServer";

startPushedNotificationTask();

const me = makeIdentity();
const peer = makeIdentity();
const NSEC = encodeNsec(me.secretKey);
const rawWrap = JSON.parse(
  JSON.stringify(
    wrapEvent(
      {
        pubkey: peer.pubkey,
        created_at: 1_754_000_000,
        kind: 14,
        tags: [["p", me.pubkey]],
        content: "Posílám fakturu",
      },
      peer.secretKey,
      me.pubkey,
    ),
  ),
);
const decodedWrap = decodeWrapForIdentity(rawWrap, me.secretKey);
const ctx = (
  names: Record<string, string> = {},
  blocked: string[] = [],
): NotificationContext => ({
  recipientPubkey: me.pubkey,
  readRelays: ["wss://relay.example"],
  language: "cs",
  operatorPubkey: null,
  contactNames: names,
  blockedPubkeys: blocked,
});
const asRec = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null
    ? Object.fromEntries(Object.entries(v))
    : {};
let reqs: Array<{ path: string; body: Record<string, unknown> }>;

beforeEach(() => {
  phone.items.clear();
  phone.os = "android";
  phone.appState = "background";
  phone.taskRegistered = true;
  phone.nsec = NSEC;
  phone.context = ctx({ [peer.pubkey]: "Jana" });
  phone.fetched = decodedWrap;
  phone.channels.length = 0;
  phone.scheduled.length = 0;
  reqs = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const path = url.slice(SERVER.length);
      const body = asRec(JSON.parse(String(init.body)));
      reqs.push({ path, body });
      return path === "/auth/challenge"
        ? Response.json({
            action: body.action,
            challenge: `ch-${String(body.action)}`,
            expiresAt: Date.now() + 60_000,
            pubkey: me.pubkey,
          })
        : new Response("");
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("native push registration, Android task, iOS NSE, protocol, and JSC codec", () => {
  it("registers dataOnly on Android when task active, visible otherwise/iOS, and proves ownership on unregister", async () => {
    expect(await registerNativePushNotifications(NSEC)).toEqual({
      success: true,
    });
    expect(phone.channels).toEqual([{ id: "linky_messages", importance: 4 }]);
    expect(
      reqs.find((r) => r.path === "/native/subscribe")?.body,
    ).toMatchObject({
      cleanupLegacySubscriptions: true,
      device: { platform: "expo", token: "Tok@p1", dataOnly: true },
      recipientPubkeys: [me.pubkey],
    });
    await expect(nativePushOps.isEnabled(NSEC)).resolves.toBe(true);

    phone.taskRegistered = false;
    await registerNativePushNotifications(NSEC);
    expect(reqs.at(-1)?.body.device).not.toHaveProperty("dataOnly");
    phone.os = "ios";
    await registerNativePushNotifications(NSEC);
    expect(reqs.at(-1)?.body.device).toEqual({
      platform: "expo",
      token: "Tok@p1",
    });

    reqs = [];
    expect(
      await unregisterOnServer(SERVER, NSEC, "/native/unsubscribe", {
        token: "t1",
      }),
    ).toBe(true);
    const proofs = reqs[1]?.body.proofs;
    const v = verifyPushOwnershipProof(
      asRec(Array.isArray(proofs) ? proofs[0] : null).event,
    );
    expect(Result.isSuccess(v) && v.success).toMatchObject({
      action: "unsubscribe",
      challenge: "ch-unsubscribe",
      event: { pubkey: me.pubkey },
    });
  });

  it("decrypts & stacks Android data-only pushes, falls back unfetched, and drops foreign/foreground/disabled/blocked/reminders", async () => {
    const push = {
      type: "nostr_inbox",
      route: "#contacts",
      outerEventId: WRAP_ID,
      recipientPubkey: me.pubkey,
      recipientNpub: encodeNpub(me.pubkey),
      createdAt: 1_754_000_000,
    };
    const recv = (d: Record<string, unknown>) =>
      phone.task?.({
        data: { notification: null, data: { dataString: JSON.stringify(d) } },
      });

    await recv(push);
    expect(phone.scheduled[0]).toEqual({
      identifier: WRAP_ID,
      content: {
        title: "Jana",
        body: "Posílám fakturu",
        data: { ...push, senderPubkey: peer.pubkey },
        threadIdentifier: peer.pubkey,
      },
      trigger: { channelId: "linky_messages" },
    });
    phone.context = ctx();
    await recv(push);
    expect(phone.scheduled[1]?.content).toMatchObject({
      title: formatShortNpub(encodeNpub(peer.pubkey)),
    });
    phone.fetched = null;
    await recv(push);
    expect(phone.scheduled[2]?.content).toEqual({
      title: "Linky",
      body: "Nová aktivita v Linky",
      data: push,
    });

    phone.scheduled.length = 0;
    phone.fetched = decodedWrap;
    phone.nsec = encodeNsec(makeIdentity().secretKey);
    await recv(push);
    phone.nsec = NSEC;
    phone.appState = "active";
    await recv(push);
    phone.appState = "background";
    phone.items.set("linky.push_notifications_disabled", "1");
    await recv(push);
    phone.items.clear();
    phone.context = ctx({ [peer.pubkey]: "Jana" }, [peer.pubkey]);
    await recv(push);
    phone.context = ctx();
    await recv({
      type: "recurring_reminder",
      notifyAtSec: 1_754_000_060,
      recipientPubkey: me.pubkey,
    });
    expect(phone.scheduled).toEqual([]);
  });

  it("disambiguates contactNamesOf, decrypts/filters in iOS NSE, and round-trips UTF-8 in JSC codec", () => {
    const [j1, j2, petr] = [
      makeIdentity().pubkey,
      makeIdentity().pubkey,
      makeIdentity().pubkey,
    ];
    const names = contactNamesOf([
      { npub: encodeNpub(j1), name: "Jana" },
      { npub: encodeNpub(j2), name: "Jana" },
      { npub: encodeNpub(petr), name: "Petr", archivedAtSec: 1_754_000_000 },
      { npub: null, name: "No key" },
    ]);
    expect(Object.keys(names).sort()).toEqual([j1, j2].sort());
    expect(names[j1]).toMatch(/^Jana \(npub1/);
    expect(names[j1]).not.toBe(names[j2]);

    const fn: unknown = Reflect.get(globalThis, "linkyNotification");
    if (typeof fn !== "function") throw new Error("missing linkyNotification");
    const call = (o: Record<string, unknown> = {}): unknown => {
      const out: unknown = fn(
        JSON.stringify({
          nsec: NSEC,
          recipientPubkey: me.pubkey,
          wrap: rawWrap,
          context: ctx(),
          ...o,
        }),
      );
      return typeof out === "string" ? JSON.parse(out) : out;
    };
    expect(call({ context: ctx({ [peer.pubkey]: "Jana" }) })).toEqual({
      title: "Jana",
      body: "Posílám fakturu",
      senderPubkey: peer.pubkey,
    });
    expect(call()).toMatchObject({
      title: formatShortNpub(encodeNpub(peer.pubkey)),
    });
    for (const bad of [
      { recipientPubkey: peer.pubkey },
      { context: { ...ctx(), recipientPubkey: peer.pubkey } },
      { wrap: { kind: 1059 } },
      { context: ctx({}, [peer.pubkey]) },
    ])
      expect(call(bad)).toBeNull();

    const platform = { TextEncoder, TextDecoder };
    Object.assign(globalThis, {
      TextEncoder: undefined,
      TextDecoder: undefined,
    });
    try {
      installTextCodec();
      const text = "Ahoj, posílám fakturu 👋 €";
      const bytes = new TextEncoder().encode(text);
      expect([...bytes]).toEqual([...new platform.TextEncoder().encode(text)]);
      expect(new TextDecoder().decode(bytes)).toBe(text);
      expect(new TextDecoder().decode(bytes.buffer)).toBe(text);
      expect(new TextDecoder().decode(Uint8Array.of(0xff, 0x41))).toBe(
        "\uFFFDA",
      );
    } finally {
      Object.assign(globalThis, platform);
    }
  });
});
