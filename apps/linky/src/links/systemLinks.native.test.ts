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
const any = () => true;

afterEach(() => {
  inboundLinks.reset();
  notifications.module.clearLastNotificationResponse();
});

describe("notification taps", () => {
  it("forgets the tap the system still holds", () => {
    notifications.tap("stale", INBOX, false);
    forgetSystemLinks();
    const stop = listenForSystemLinks();
    stop();

    expect(inboundLinks.take(any)).toBeNull();
  });
});
