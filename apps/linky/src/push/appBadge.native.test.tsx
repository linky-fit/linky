import { makeIdentity } from "@linky-fit/linkstr/testing";
import { beforeEach, expect, it, vi } from "vitest";
import { addPushedPeer, setAppBadge } from "./appBadge.native";

const phone = vi.hoisted(() => {
  const file: { text: string | null } = { text: null };
  return {
    os: "android",
    file,
    setCount: vi.fn(async () => true),
    iosBadge: vi.fn(async () => true),
    dismiss: vi.fn(async () => {}),
    presented: vi.fn<() => Promise<ReturnType<typeof request>[]>>(
      async () => [],
    ),
  };
});
vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
  },
}));
vi.mock("expo", () => ({
  requireOptionalNativeModule: () => ({ setCount: phone.setCount }),
}));
vi.mock("expo-notifications", () => ({
  setBadgeCountAsync: phone.iosBadge,
  getPresentedNotificationsAsync: phone.presented,
  dismissNotificationAsync: phone.dismiss,
}));
vi.mock("./notificationContextFile.native", () => ({
  notificationFile: () => ({
    get exists() {
      return phone.file.text !== null;
    },
    writeSync: (text: string) => {
      phone.file.text = text;
    },
    textSync: () => phone.file.text,
    delete: () => {
      phone.file.text = null;
    },
  }),
}));

const recipientPubkey = makeIdentity().pubkey;
const first = makeIdentity().pubkey;
const second = makeIdentity().pubkey;
const initial = { recipientPubkey, peers: [first], groups: 1 };

beforeEach(() => {
  vi.clearAllMocks();
  phone.os = "android";
  phone.file.text = null;
});

it("adds each decrypted sender once to the last count and ignores another identity", async () => {
  await setAppBadge(initial);
  await addPushedPeer(recipientPubkey, first);
  await addPushedPeer(recipientPubkey, second);
  await addPushedPeer(recipientPubkey, second);
  await addPushedPeer(first, recipientPubkey);
  expect(phone.setCount.mock.calls).toEqual([[2], [3]]);
  await setAppBadge(initial);
  expect(phone.presented).not.toHaveBeenCalled();
  await setAppBadge(null);
  expect(phone.file.text).toBeNull();
  expect(phone.setCount).toHaveBeenLastCalledWith(0);
  expect(phone.iosBadge).not.toHaveBeenCalled();
});

it("dismisses only read inbox messages on Android, preserving reminders and other senders", async () => {
  await setAppBadge({ ...initial, peers: [first, second] });
  phone.presented.mockResolvedValueOnce([
    request("read", "nostr_inbox", second),
    request("unread", "nostr_inbox", first),
    request("reminder", "recurring_reminder", second),
  ]);
  await setAppBadge(initial);
  expect(phone.dismiss.mock.calls).toEqual([["read"]]);
});

it("restores the iOS count after a rejected update, then clears it on sign-out", async () => {
  phone.os = "ios";
  phone.iosBadge.mockRejectedValueOnce(new Error("denied"));
  await setAppBadge(initial);
  await setAppBadge(initial);
  await setAppBadge(null);
  expect(phone.iosBadge.mock.calls).toEqual([[2], [2], [0]]);
  expect(phone.file.text).toBeNull();
});

const request = (identifier: string, type: string, senderPubkey: string) => ({
  request: {
    identifier,
    content: { data: { type, senderPubkey, recipientPubkey } },
  },
});
