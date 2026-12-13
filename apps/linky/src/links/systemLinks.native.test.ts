import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testTokenText } from "../../test/cashuToken";
import { ignoreSelfRead, SELF_READ_MS } from "../nfc/selfRead";
import { listenForSystemLinks } from "./systemLinks.native";
import { inboundLinks } from "./pendingLinks";

interface Phone {
  onUrl: ((event: { url: string }) => void) | null;
  onTag: ((url: string) => void) | null;
  readonly clearInitialURL: () => void;
  readonly clearPendingNfcLink: () => void;
}

/** What the phone delivers: expo-linking's URLs and the NFC module's text links. */
const phone = vi.hoisted(
  (): Phone => ({
    onUrl: null,
    onTag: null,
    clearInitialURL: vi.fn(),
    clearPendingNfcLink: vi.fn(),
  }),
);
vi.mock("../sharing/native.native", () => ({ forgetShares: () => {} }));
vi.mock("expo", () => ({
  requireNativeModule: () => ({
    getLinkingURL: () => null,
    clearInitialURL: phone.clearInitialURL,
    addListener: (_: string, listener: (event: { url: string }) => void) => {
      phone.onUrl = listener;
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
  onNfcLink: (listener: (url: string) => void) => {
    phone.onTag = listener;
    return () => {};
  },
}));

const WRITTEN = `cashu://${testTokenText}`;

let stopListening = () => {};
beforeEach(() => {
  vi.useFakeTimers();
  inboundLinks.reset();
  stopListening = listenForSystemLinks();
});
afterEach(() => {
  stopListening();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("a link read right after writing it to a tag", () => {
  it.each([
    [
      "a URI record",
      (url: string) => phone.onUrl?.({ url }),
      phone.clearInitialURL,
    ],
    [
      "a text record",
      (url: string) => phone.onTag?.(url),
      phone.clearPendingNfcLink,
    ],
  ])(
    "from %s is dropped and released for 4 seconds",
    async (_, read, release) => {
      ignoreSelfRead(WRITTEN);
      await vi.advanceTimersByTimeAsync(SELF_READ_MS - 1);
      read(WRITTEN);
      expect(inboundLinks.waiting()).toBe(false);
      expect(release).toHaveBeenCalledOnce();

      await vi.advanceTimersByTimeAsync(1);
      read(WRITTEN);
      expect(inboundLinks.waiting()).toBe(true);
    },
  );

  it("does not hold back another link", () => {
    ignoreSelfRead(WRITTEN);
    phone.onTag?.(`nostr://npub1${"q".repeat(58)}`);
    expect(inboundLinks.waiting()).toBe(true);
  });
});
