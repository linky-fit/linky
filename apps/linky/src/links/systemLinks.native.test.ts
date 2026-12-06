import { afterEach, describe, expect, it, vi } from "vitest";

type Response = {
  notification: {
    date: number;
    request: { identifier: string; content: { data: Record<string, unknown> } };
  };
};

/** expo-notifications' native side: the newest tapped notification and the tap listeners. */
const notifications = vi.hoisted(() => {
  let last: Response | null = null;
  const listeners = new Set<(response: Response) => void>();
  return {
    /** The user taps a notification; `running` false is a tap that cold-started the app. */
    tap: (
      identifier: string,
      data: Record<string, unknown>,
      running = true,
      date = 1,
    ) => {
      last = {
        notification: { date, request: { identifier, content: { data } } },
      };
      if (running) for (const listener of [...listeners]) listener(last);
    },
    last: () => last,
    module: {
      getLastNotificationResponse: () => last,
      clearLastNotificationResponse: () => {
        last = null;
      },
      addNotificationResponseReceivedListener: (
        listener: (response: Response) => void,
      ) => {
        listeners.add(listener);
        return { remove: () => listeners.delete(listener) };
      },
    },
  };
});
vi.mock("expo-notifications", () => notifications.module);
vi.mock("expo", () => ({
  requireNativeModule: () => ({
    getLinkingURL: () => null,
    clearInitialURL: () => {},
    addListener: () => ({ remove: () => {} }),
  }),
}));

import { inboundLinks } from "./pendingLinks";
import { forgetSystemLinks, listenForSystemLinks } from "./systemLinks.native";

const INBOX = {
  type: "nostr_inbox",
  route: "#contacts",
  outerEventId: "wrap-1",
  recipientPubkey: "a".repeat(64),
};
const REMINDER = {
  type: "recurring_reminder",
  route: "#wallet",
  recipientPubkey: "a".repeat(64),
  notifyAtSec: 1_700_000_000,
};
const any = () => true;

afterEach(() => {
  inboundLinks.reset();
  notifications.module.clearLastNotificationResponse();
});

describe("notification taps", () => {
  it("offers the tap that cold-started the app once, and releasing it clears the system's copy", () => {
    notifications.tap("cold", INBOX, false);
    const stop = listenForSystemLinks();
    notifications.tap("cold", INBOX);

    const entry = inboundLinks.take(any);
    stop();
    expect(entry).toMatchObject({
      link: { _tag: "NotificationOpen", detail: INBOX },
      source: "notification",
    });
    expect(notifications.last()).toBeNull();
    expect(inboundLinks.take(any)).toBeNull();
  });

  it("offers a reminder tapped while the app runs", () => {
    const stop = listenForSystemLinks();
    notifications.tap("reminder", REMINDER);
    stop();

    expect(inboundLinks.take(any)?.link).toEqual({
      _tag: "NotificationOpen",
      detail: REMINDER,
    });
  });

  it("offers a later notification that reuses an earlier one's tag", () => {
    const stop = listenForSystemLinks();
    notifications.tap("chat-alice", INBOX, true, 1);
    inboundLinks.take(any);
    notifications.tap("chat-alice", REMINDER, true, 2);
    stop();

    expect(inboundLinks.take(any)?.link).toEqual({
      _tag: "NotificationOpen",
      detail: REMINDER,
    });
  });

  it("forgets the tap the system still holds", () => {
    notifications.tap("stale", INBOX, false);
    forgetSystemLinks();
    const stop = listenForSystemLinks();
    stop();

    expect(inboundLinks.take(any)).toBeNull();
  });
});
