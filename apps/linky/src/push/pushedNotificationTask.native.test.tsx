import {
  decodeWrapForIdentity,
  encodeNpub,
  encodeNsec,
  type WrapInboxEvent,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import { wrapEvent } from "nostr-tools/nip59";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationContext } from "./pushedNotification";

const me = makeIdentity();
const peer = makeIdentity();
const WRAP_ID = "a".repeat(64);

interface Phone {
  appState: string;
  nsec: string | null;
  context: unknown;
  fetched: unknown;
  readonly pushed: ReturnType<typeof vi.fn>;
  readonly items: Map<string, string>;
  readonly scheduled: Array<Record<string, unknown>>;
  task: ((body: { data: unknown }) => Promise<void>) | null;
}

/** The phone the task runs on: its app state, stores and what it scheduled. */
const phone = vi.hoisted(
  (): Phone => ({
    appState: "background",
    nsec: null,
    context: null,
    fetched: null,
    pushed: vi.fn(async () => {}),
    items: new Map<string, string>(),
    scheduled: new Array<Record<string, unknown>>(),
    task: null,
  }),
);

const wakeCall = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../calls/system.native", () => ({ wakeCall }));
vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return phone.appState;
    },
  },
  Platform: { OS: "android" },
}));
vi.mock("expo-notifications", () => ({
  registerTaskAsync: async () => null,
  scheduleNotificationAsync: async (request: Record<string, unknown>) =>
    void phone.scheduled.push(request),
}));
vi.mock("expo-task-manager", () => ({
  defineTask: (
    _name: string,
    task: (body: { data: unknown }) => Promise<void>,
  ) => {
    phone.task = task;
  },
}));
vi.mock("./appBadge.native", () => ({ addPushedPeer: phone.pushed }));
vi.mock("./nativePush.native", () => ({
  ANDROID_CHANNEL_ID: "linky_messages",
  PUSHED_NOTIFICATION_TASK: "linky.pushed-notification",
}));
vi.mock("../platform/config", () => ({
  appConfig: { nostrRelays: { allowInsecureLocalhostRelays: false } },
}));
vi.mock("../platform/deviceLanguage", () => ({ deviceLanguage: () => "en" }));
vi.mock("../platform/deviceStorage.native", () => ({
  deviceKv: {
    getItem: (key: string) => phone.items.get(key) ?? null,
    setItem: (key: string, value: string) => void phone.items.set(key, value),
    removeItem: (key: string) => void phone.items.delete(key),
  },
}));
vi.mock("../platform/secretStore.native", () => ({
  deviceSecretStore: { read: async () => phone.nsec },
}));
vi.mock("./notificationContextFile.native", () => ({
  readNotificationContext: async () => phone.context,
}));
vi.mock("@linky-fit/linkstr", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr")>()),
  runLinkstr: async () => phone.fetched,
}));

const { startPushedNotificationTask } =
  await import("./pushedNotificationTask.native");
startPushedNotificationTask();

const chatFromPeer = (content: string): WrapInboxEvent =>
  decodeWrapForIdentity(
    JSON.parse(
      JSON.stringify(
        wrapEvent(
          {
            pubkey: peer.pubkey,
            created_at: 1_754_000_000,
            kind: 14,
            tags: [["p", me.pubkey]],
            content,
          },
          peer.secretKey,
          me.pubkey,
        ),
      ),
    ),
    me.secretKey,
  );

const context = (
  contactNames: Record<string, string> = {},
): NotificationContext => ({
  recipientPubkey: me.pubkey,
  readRelays: ["wss://relay.example"],
  language: "cs",
  operatorPubkey: null,
  contactNames,
  blockedPubkeys: [],
});

const inboxPush = {
  type: "nostr_inbox",
  route: "#contacts",
  outerEventId: WRAP_ID,
  recipientPubkey: me.pubkey,
  recipientNpub: encodeNpub(me.pubkey),
  createdAt: 1_754_000_000,
};

const receive = async (data: Record<string, unknown>) => {
  if (phone.task === null) throw new Error("the task was not defined");
  await phone.task({
    data: { notification: null, data: { dataString: JSON.stringify(data) } },
  });
};

beforeEach(() => {
  phone.appState = "background";
  phone.nsec = encodeNsec(me.secretKey);
  phone.context = context({ [peer.pubkey]: "Jana" });
  phone.fetched = chatFromPeer("Posílám fakturu");
  phone.pushed.mockClear();
  phone.items.clear();
  phone.scheduled.length = 0;
});

describe("the Android pushed notification task", () => {
  it("shows the decrypted message under the contact's name, stacked by conversation", async () => {
    await receive(inboxPush);
    expect(phone.pushed).toHaveBeenCalledWith(me.pubkey, peer.pubkey);
    expect(phone.scheduled).toEqual([
      {
        identifier: WRAP_ID,
        content: {
          title: "Jana",
          body: "Posílám fakturu",
          data: { ...inboxPush, senderPubkey: peer.pubkey },
          threadIdentifier: peer.pubkey,
        },
        trigger: { channelId: "linky_messages" },
      },
    ]);
  });

  it("names a sender who is no contact by their short npub", async () => {
    phone.context = context();
    await receive(inboxPush);
    expect(phone.scheduled[0]?.content).toMatchObject({
      title: formatShortNpub(encodeNpub(peer.pubkey)),
    });
  });

  it("falls back to a generic notification when the wrap cannot be fetched", async () => {
    phone.fetched = null;
    await receive(inboxPush);
    expect(phone.pushed).not.toHaveBeenCalled();
    expect(phone.scheduled[0]?.content).toEqual({
      title: "Linky",
      body: "Nová aktivita v Linky",
      data: inboxPush,
    });
  });

  it("shows nothing for another identity, in the foreground or once the user turned notifications off", async () => {
    phone.nsec = encodeNsec(makeIdentity().secretKey);
    await receive(inboxPush);
    phone.nsec = encodeNsec(me.secretKey);
    phone.appState = "active";
    await receive(inboxPush);
    phone.appState = "background";
    phone.items.set("linky.push_notifications_disabled", "1");
    await receive(inboxPush);
    expect(phone.scheduled).toEqual([]);
  });

  it("drops a blocked sender's message and leaves reminders to their visible push", async () => {
    phone.context = {
      ...context({ [peer.pubkey]: "Jana" }),
      blockedPubkeys: [peer.pubkey],
    };
    await receive(inboxPush);
    phone.context = context();
    await receive({
      type: "recurring_reminder",
      route: "#wallet",
      notifyAtSec: 1_754_000_060,
      recipientPubkey: me.pubkey,
      recipientNpub: encodeNpub(me.pubkey),
    });
    expect(phone.scheduled).toEqual([]);
  });
});

it("passes call wakes to the call handler without posting a message notification", async () => {
  const callId = crypto.randomUUID();
  await receive({
    type: "voice_call",
    callId,
    wrapId: WRAP_ID,
    expiresAt: 1_754_000_000,
  });
  expect(wakeCall).toHaveBeenCalledWith(callId, WRAP_ID);
  expect(phone.scheduled).toEqual([]);
});
