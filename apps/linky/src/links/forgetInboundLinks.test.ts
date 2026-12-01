import { afterEach, describe, expect, it, vi } from "vitest";

/** expo-linking's native side: the newest URL the system opened the app with, kept across restarts of the JS. */
const native = vi.hoisted(() => {
  let cached: string | null = null;
  const listeners = new Set<(event: { readonly url: string }) => void>();
  return {
    /** The system opens the app with `url`; `deliver` false is a restart that comes before the JS hears of it. */
    open: (url: string, deliver = true) => {
      cached = url;
      if (deliver) for (const listener of [...listeners]) listener({ url });
    },
    cached: () => cached,
    module: {
      getLinkingURL: () => cached,
      clearInitialURL: () => {
        cached = null;
      },
      addListener: (
        _event: "onURLReceived",
        listener: (event: { readonly url: string }) => void,
      ) => {
        listeners.add(listener);
        return { remove: () => listeners.delete(listener) };
      },
    },
  };
});
vi.mock("expo", () => ({ requireNativeModule: () => native.module }));
vi.mock("./systemLinks", () => import("./systemLinks.native"));

import { makeWalletWork } from "../platform/walletWork";
import {
  forgetInboundLinks,
  restartForgettingLinks,
} from "./forgetInboundLinks";
import { inboundLinks } from "./pendingLinks";
import { listenForSystemLinks } from "./systemLinks";

const NPUB = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
const any = () => true;

afterEach(() => {
  inboundLinks.reset();
  native.module.clearInitialURL();
});

/** A JS run whose restart waits for one wallet operation, as the phone's ports compose it. */
const runWithWalletWork = () => {
  const restart = vi.fn(() => {
    // What the next start reads: the URL still cached, offered to a fresh JS run.
    inboundLinks.reset();
    listenForSystemLinks()();
  });
  const walletWork = makeWalletWork(restartForgettingLinks(restart));
  let settle = () => {};
  walletWork.deferUpdateWhile(
    new Promise<void>((resolve) => (settle = resolve)),
  );
  const stopListening = listenForSystemLinks();
  return { restart, walletWork, settle, stopListening };
};

describe("forgetInboundLinks", () => {
  it.each([
    ["delivered to the JS", true],
    ["only cached by the system", false],
  ])(
    "leaves the next identity no link that arrived %s between the commit and the deferred restart",
    async (_, deliver) => {
      const { restart, walletWork, settle, stopListening } =
        runWithWalletWork();

      forgetInboundLinks();
      walletWork.reload();
      native.open(`nostr:${NPUB}`, deliver);
      expect(inboundLinks.take(any)).toBeNull();
      expect(restart).not.toHaveBeenCalled();

      settle();
      await vi.waitFor(() => expect(restart).toHaveBeenCalledOnce());
      stopListening();

      expect(native.cached()).toBeNull();
      expect(inboundLinks.take(any)).toBeNull();
    },
  );

  it("keeps the system's link for a restart nothing closed, as signing in does", async () => {
    const { restart, walletWork, settle, stopListening } = runWithWalletWork();
    native.open(`nostr:${NPUB}`);
    walletWork.reload();
    settle();
    await vi.waitFor(() => expect(restart).toHaveBeenCalledOnce());
    stopListening();

    expect(native.cached()).toBe(`nostr:${NPUB}`);
    expect(inboundLinks.take(any)?.link).toEqual({
      _tag: "Text",
      text: `nostr:${NPUB}`,
    });
  });
});
