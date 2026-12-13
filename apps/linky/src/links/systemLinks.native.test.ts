import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testTokenText } from "../../test/cashuToken";
import { ignoreSelfRead, SELF_READ_MS } from "../nfc/selfRead";
import { inboundLinks } from "./pendingLinks";
import { listenForSystemLinks } from "./systemLinks.native";

const phone = vi.hoisted(
  (): {
    onUrl: ((e: { url: string }) => void) | null;
    onTag: ((url: string) => void) | null;
    readonly clearInitialURL: () => void;
    readonly clearPendingNfcLink: () => void;
  } => ({
    onUrl: null,
    onTag: null,
    clearInitialURL: vi.fn(),
    clearPendingNfcLink: vi.fn(),
  }),
);
vi.mock("expo", () => ({
  requireNativeModule: () => ({
    getLinkingURL: () => null,
    clearInitialURL: phone.clearInitialURL,
    addListener: (_: string, l: (e: { url: string }) => void) => {
      phone.onUrl = l;
      return { remove: () => {} };
    },
  }),
}));
vi.mock("expo-notifications", () => ({
  getLastNotificationResponse: () => null,
  addNotificationResponseReceivedListener: () => ({ remove: () => {} }),
  clearLastNotificationResponse: () => {},
}));
vi.mock("../nfc/nfc.native", () => ({
  pendingNfcLink: () => null,
  clearPendingNfcLink: phone.clearPendingNfcLink,
  onNfcLink: (l: (url: string) => void) => {
    phone.onTag = l;
    return () => {};
  },
}));

const WRITTEN = `cashu://${testTokenText}`;
let stop = () => {};
beforeEach(() => {
  vi.useFakeTimers();
  inboundLinks.reset();
  stop = listenForSystemLinks();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("NFC self-read suppression", () => {
  it.each([
    [
      "URI record",
      (url: string) => phone.onUrl?.({ url }),
      phone.clearInitialURL,
    ],
    [
      "text record",
      (url: string) => phone.onTag?.(url),
      phone.clearPendingNfcLink,
    ],
  ])("drops %s for 4 seconds then accepts it", async (_, read, release) => {
    ignoreSelfRead(WRITTEN);
    await vi.advanceTimersByTimeAsync(SELF_READ_MS - 1);
    read(WRITTEN);
    expect(inboundLinks.waiting()).toBe(false);
    expect(release).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    read(WRITTEN);
    expect(inboundLinks.waiting()).toBe(true);
  });

  it("does not hold back another link", () => {
    ignoreSelfRead(WRITTEN);
    phone.onTag?.(`nostr://npub1${"q".repeat(58)}`);
    expect(inboundLinks.waiting()).toBe(true);
  });
});
