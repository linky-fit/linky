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

import { memoryKv } from "@linky-fit/linky-core/testing/appRegistry";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { makeWalletWork } from "../platform/walletWork";
import {
  discardLinkCachedBeforeCommit,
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

/** A new JS run as boot starts it: memory empty, the commit's cached link discarded, then the shell listening. */
const nextStart = (kv: KeyValuePort, signOutPending = false) => {
  inboundLinks.reset();
  discardLinkCachedBeforeCommit(kv, signOutPending);
  return listenForSystemLinks();
};

/** An identity switch committing: its record of the cached link, then intake closing. */
const commitIdentitySwitch = (kv: KeyValuePort) => {
  expect(forgetCachedLinkAtNextStart(kv)).toBe(true);
  forgetInboundLinks();
};

/** A JS run whose restart waits for one wallet operation, as the phone's ports compose it; `beforeNextStart` runs between the restart and the next JS start. */
const runWithWalletWork = (beforeNextStart: () => void = () => {}) => {
  const { kv } = memoryKv();
  let stopNextStart = () => {};
  const restart = vi.fn(() => {
    beforeNextStart();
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

  it.each([
    "before the restart was asked",
    "while the restart waits for wallet work",
    "after the restart, before the next JS start",
  ] as const)(
    "has the next start read no link the system cached %s, and handle a later one",
    async (moment) => {
      const cache = () => native.open(`nostr:${NPUB}`, false);
      const { kv, restart, walletWork, settle, stopListening, stopNextStart } =
        runWithWalletWork(
          moment === "after the restart, before the next JS start"
            ? cache
            : undefined,
        );

      commitIdentitySwitch(kv);
      if (moment === "before the restart was asked") cache();
      walletWork.reload();
      if (moment === "while the restart waits for wallet work") cache();
      settle();
      await vi.waitFor(() => expect(restart).toHaveBeenCalledOnce());
      stopListening();

      expect(inboundLinks.take(any)).toBeNull();
      native.open(`nostr:${LATER_NPUB}`);
      stopNextStart();
      expect(inboundLinks.take(any)?.link).toEqual({
        _tag: "Text",
        text: `nostr:${LATER_NPUB}`,
      });
    },
  );

  it("has the start that finishes a sign-out read no link the system cached before it, and handle a later one", () => {
    native.open(`nostr:${NPUB}`, false);
    const stop = nextStart(memoryKv().kv, true);

    expect(inboundLinks.take(any)).toBeNull();
    native.open(`nostr:${LATER_NPUB}`);
    stop();
    expect(inboundLinks.take(any)?.link).toEqual({
      _tag: "Text",
      text: `nostr:${LATER_NPUB}`,
    });
  });

  it("discards only at the first start after the commit", () => {
    const { kv } = memoryKv();
    commitIdentitySwitch(kv);
    nextStart(kv)();
    native.open(`nostr:${NPUB}`, false);
    const stop = nextStart(kv);
    stop();

    expect(inboundLinks.take(any)?.link).toEqual({
      _tag: "Text",
      text: `nostr:${NPUB}`,
    });
  });

  it("keeps the system's link for a restart nothing closed, as signing in does", async () => {
    const { restart, walletWork, settle, stopListening, stopNextStart } =
      runWithWalletWork();
    native.open(`nostr:${NPUB}`);
    walletWork.reload();
    settle();
    await vi.waitFor(() => expect(restart).toHaveBeenCalledOnce());
    stopListening();
    stopNextStart();

    expect(native.cached()).toBe(`nostr:${NPUB}`);
    expect(inboundLinks.take(any)?.link).toEqual({
      _tag: "Text",
      text: `nostr:${NPUB}`,
    });
  });
});
