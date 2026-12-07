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
vi.mock("expo-notifications", () => ({
  getLastNotificationResponse: () => null,
  clearLastNotificationResponse: () => {},
  addNotificationResponseReceivedListener: () => ({ remove: () => {} }),
}));
vi.mock("./systemLinks", () => import("./systemLinks.native"));

import { memoryKv } from "@linky-fit/linky-core/testing/appRegistry";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { makeWalletWork } from "../platform/walletWork";
import {
  discardLinkCachedBeforeSignOut,
  discardLinkCachedBeforeSwitch,
  forgetCachedLinkAtNextStart,
  forgetInboundLinks,
} from "./forgetInboundLinks";
import { inboundLinks } from "./pendingLinks";
import { listenForSystemLinks } from "./systemLinks";

const NPUB = "npub1kkht6jvgr8mt4844saf80j5jjwyy6fdy90sxsuxt4hfv8pel499s96jvz8";
const LATER_NPUB =
  "npub1sg6plzptd64u62a878hep2kev88swjh3tw00gjsfl8f237lmu63q0uf63m";
const any = () => true;

afterEach(() => {
  inboundLinks.reset();
  native.module.clearInitialURL();
});

/** A new JS run as boot starts it on `activeNpub`: memory empty, the commit's cached link discarded, then the shell listening. */
const nextStart = (
  kv: KeyValuePort,
  {
    signOutPending = false,
    activeNpub = LATER_NPUB,
  }: {
    readonly signOutPending?: boolean;
    readonly activeNpub?: string | null;
  } = {},
) => {
  inboundLinks.reset();
  discardLinkCachedBeforeSignOut(signOutPending);
  discardLinkCachedBeforeSwitch(kv, activeNpub);
  return listenForSystemLinks();
};

/** An identity switch committing: its record of the cached link, then intake closing. */
const commitIdentitySwitch = (kv: KeyValuePort) => {
  expect(forgetCachedLinkAtNextStart(kv, LATER_NPUB)).toBe(true);
  forgetInboundLinks();
};

/** A JS run whose restart waits for one wallet operation, as the phone's ports compose it. */
const runWithWalletWork = () => {
  const { kv } = memoryKv();
  let stopNextStart = () => {};
  const restart = vi.fn(() => {
    stopNextStart = nextStart(kv);
  });
  const walletWork = makeWalletWork(restart);
  let settle = () => {};
  walletWork.deferUpdateWhile(
    new Promise<void>((resolve) => (settle = resolve)),
  );
  const stopListening = listenForSystemLinks();
  return {
    kv,
    restart,
    walletWork,
    settle,
    stopListening,
    stopNextStart: () => stopNextStart(),
  };
};

describe("forgetInboundLinks", () => {
  it.each([
    ["delivered to the JS", true],
    ["only cached by the system", false],
  ])(
    "leaves the next identity no link that arrived %s between the commit and the deferred restart",
    async (_, deliver) => {
      const { kv, restart, walletWork, settle, stopListening, stopNextStart } =
        runWithWalletWork();

      commitIdentitySwitch(kv);
      walletWork.reload();
      native.open(`nostr:${NPUB}`, deliver);
      expect(inboundLinks.take(any)).toBeNull();
      expect(restart).not.toHaveBeenCalled();

      settle();
      await vi.waitFor(() => expect(restart).toHaveBeenCalledOnce());
      stopListening();
      stopNextStart();

      expect(native.cached()).toBeNull();
      expect(inboundLinks.take(any)).toBeNull();
    },
  );

  it("has the start that finishes a sign-out read no link the system cached before it, and handle a later one", () => {
    native.open(`nostr:${NPUB}`, false);
    const stop = nextStart(memoryKv().kv, {
      signOutPending: true,
      activeNpub: null,
    });

    expect(inboundLinks.take(any)).toBeNull();
    native.open(`nostr:${LATER_NPUB}`);
    stop();
    expect(inboundLinks.take(any)?.link).toEqual({
      _tag: "Text",
      text: `nostr:${LATER_NPUB}`,
    });
  });
});
