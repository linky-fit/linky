// @vitest-environment jsdom
import {
  IDENTITY_SECRET_KEYS,
  makeIdentitySecrets,
} from "@linky-fit/linky-core/platform/identitySecrets";
import {
  makeTestAppRegistry,
  memoryKv,
  signedInSession,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { NOSTR_NSEC_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { walletWithMove } from "../../test/walletMove";
import { makeWebLocks } from "../../test/webLocks";
import { finishPendingSignOut, wipeDeviceData } from "./deviceData";
import { isLogoutPending } from "./logoutWipe.web";
import { mirroringActiveNsec } from "./pushNsecMirror.web";
import { browserSecretStore } from "./secrets.web";
import { makeWalletWork } from "./walletWork";

vi.mock("./config", () => ({ appConfig: { appVersion: "test" } }));
vi.mock("./buildInfo", () => ({ appCommit: "0123abc" }));

const pushCopy = vi.hoisted(() => ({
  clear: vi.fn(async () => {}),
  set: vi.fn<(nsec: string) => Promise<void>>(async () => {}),
}));
vi.mock("./pushNsecStorage.web", () => ({
  clearStoredPushNsec: pushCopy.clear,
  setStoredPushNsec: pushCopy.set,
}));

const NSEC = "nsec1signedin";

/** A signed-in browser: its identity secrets in localStorage, as every web release keeps them. */
const signIn = () => {
  for (const key of IDENTITY_SECRET_KEYS)
    localStorage.setItem(key, `${key} value`);
  localStorage.setItem(NOSTR_NSEC_STORAGE_KEY, NSEC);
};

const signedIn = () => localStorage.getItem(NOSTR_NSEC_STORAGE_KEY) === NSEC;

/** A registry whose identity secrets clear the browser store, as the app's do. */
const browserRegistry = () => {
  const wipeSeedBoundState = vi.fn(async () => {});
  const ports = testPlatformPorts();
  const registry = makeTestAppRegistry({
    ports: {
      ...ports,
      secrets: {
        ...ports.secrets,
        ...makeIdentitySecrets({
          store: mirroringActiveNsec(browserSecretStore),
          kv: memoryKv().kv,
          wipeSeedBoundState,
        }),
      },
    },
  });
  return { registry, wipeSeedBoundState };
};

const opfs = vi.hoisted(() => ({ locked: false }));

let locks = makeWebLocks();

beforeEach(() => {
  pushCopy.clear.mockClear();
  pushCopy.set.mockClear();
  localStorage.clear();
  opfs.locked = false;
  locks = makeWebLocks();
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: locks,
  });
  Object.defineProperty(navigator, "storage", {
    configurable: true,
    value: {
      getDirectory: async () => ({
        keys: async function* () {
          yield ".linky-db";
        },
        removeEntry: async () => {
          if (opfs.locked)
            throw new DOMException("in use", "NoModificationAllowedError");
        },
      }),
    },
  });
  vi.stubGlobal("indexedDB", { databases: async () => [] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "locks");
  Reflect.deleteProperty(navigator, "storage");
});

describe("wipeDeviceData in a browser", () => {
  it("removes the worker's nsec copy, then marks the sign-out pending and leaves the identity to the wipe", async () => {
    signIn();
    const { registry, wipeSeedBoundState } = browserRegistry();

    await wipeDeviceData(registry);

    expect(pushCopy.clear).toHaveBeenCalledOnce();
    expect(isLogoutPending()).toBe(true);
    expect(signedIn()).toBe(true);
    expect(wipeSeedBoundState).not.toHaveBeenCalled();
  });

  it("marks nothing and rejects while the worker's nsec copy cannot be removed", async () => {
    signIn();
    pushCopy.clear.mockRejectedValueOnce(new Error("blocked"));

    await expect(wipeDeviceData(browserRegistry().registry)).rejects.toThrow(
      "blocked",
    );
    expect(isLogoutPending()).toBe(false);
    expect(signedIn()).toBe(true);
  });
});

describe("a sign-out the browser's storage does not keep", () => {
  it("rejects, marks nothing and puts the worker's nsec copy back", async () => {
    signIn();
    const setItem = Storage.prototype.setItem;
    const refuseMarker = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(function (this: Storage, key, value) {
        if (key === "linky.logoutPending")
          throw new DOMException("full", "QuotaExceededError");
        setItem.call(this, key, value);
      });
    try {
      await expect(
        wipeDeviceData(
          makeTestAppRegistry({ session: signedInSession({ nsec: NSEC }) }),
        ),
      ).rejects.toThrow("The browser's storage refused the logout.");
    } finally {
      refuseMarker.mockRestore();
    }
    expect(isLogoutPending()).toBe(false);
    expect(signedIn()).toBe(true);
    expect(pushCopy.clear).toHaveBeenCalledOnce();
    expect(pushCopy.set).toHaveBeenCalledExactlyOnceWith(NSEC);
  });
});

describe("a sign-out while wallet work runs", () => {
  it("in this tab: restarts only once the work settled, and lets no new work start meanwhile", async () => {
    signIn();
    const restart = vi.fn();
    const lifecycle = makeWalletWork(restart);
    const releasePayment = await lifecycle.acquireWalletWorkGuard();

    await wipeDeviceData(browserRegistry().registry);
    lifecycle.reload();
    await expect(lifecycle.acquireWalletWorkGuard()).rejects.toThrow(
      "The app is restarting",
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(restart).not.toHaveBeenCalled();
    expect(signedIn()).toBe(true);

    releasePayment();
    await vi.waitFor(() => expect(restart).toHaveBeenCalledOnce());
  });

  it("in another tab: wipes only once that tab's work settled", async () => {
    signIn();
    await wipeDeviceData(browserRegistry().registry);
    const releaseOtherTab = await locks.holdInAnotherTab(
      "linky.walletWork",
      "shared",
    );

    const finishing = finishPendingSignOut(testPlatformPorts());
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(signedIn()).toBe(true);
    expect(isLogoutPending()).toBe(true);

    releaseOtherTab();
    await expect(finishing).resolves.toBe("restart");
    expect(localStorage.length).toBe(0);
  });

  it("when another tab's work outlasts 30 s: fails asking to let it finish, keeps everything and finishes at the next start", async () => {
    vi.useFakeTimers();
    signIn();
    await wipeDeviceData(browserRegistry().registry);
    const releaseOtherTab = await locks.holdInAnotherTab(
      "linky.walletWork",
      "shared",
    );

    const finishing = finishPendingSignOut(testPlatformPorts());
    const failure = expect(finishing).rejects.toThrow(
      "A payment in another Linky tab is still running. Let it finish or close that tab. Then reload to finish logging out.",
    );
    await vi.advanceTimersByTimeAsync(30_000);
    await failure;
    expect(signedIn()).toBe(true);
    expect(isLogoutPending()).toBe(true);

    releaseOtherTab();
    vi.useRealTimers();
    await expect(finishPendingSignOut(testPlatformPorts())).resolves.toBe(
      "restart",
    );
    expect(localStorage.length).toBe(0);
  });

  it("cut short by a reload in the middle of the wipe: removes the identity first, stays pending and finishes at the next start", async () => {
    vi.useFakeTimers();
    signIn();
    await wipeDeviceData(browserRegistry().registry);
    opfs.locked = true;

    const finishing = finishPendingSignOut(testPlatformPorts());
    const failure = expect(finishing).rejects.toThrow(
      "Close other Linky tabs to finish logging out.",
    );
    await vi.advanceTimersByTimeAsync(10_000);
    await failure;
    expect(isLogoutPending()).toBe(true);
    expect(
      IDENTITY_SECRET_KEYS.filter((key) => localStorage.getItem(key) !== null),
    ).toEqual([]);

    opfs.locked = false;
    vi.useRealTimers();
    await expect(finishPendingSignOut(testPlatformPorts())).resolves.toBe(
      "restart",
    );
    expect(localStorage.length).toBe(0);
  });
});

describe("finishPendingSignOut in a browser", () => {
  it("with nothing pending, follows a sign-out another tab starts once its move between mints made both mint calls", async () => {
    const wallet = walletWithMove();
    const ports = testPlatformPorts();
    await expect(
      finishPendingSignOut({
        ...ports,
        lifecycle: { ...ports.lifecycle, ...wallet.work },
      }),
    ).resolves.toBe("none");
    const moving = wallet.startMove();
    await vi.waitFor(() => expect(wallet.steps).toEqual(["melt sent"]));

    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "linky.logoutPending",
        newValue: "1",
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(wallet.restart).not.toHaveBeenCalled();
    wallet.answerMelt();
    await moving;

    expect(wallet.steps).toEqual(["melt sent", "claim minted"]);
    await vi.waitFor(() => expect(wallet.restart).toHaveBeenCalledOnce());
  });

  it("with nothing pending, reloads 30 s after another tab starts a sign-out while its own wallet work does not settle", async () => {
    vi.useFakeTimers();
    const wallet = walletWithMove();
    const reload = vi.fn(wallet.work.reload);
    const ports = testPlatformPorts();
    await finishPendingSignOut({
      ...ports,
      lifecycle: { ...ports.lifecycle, ...wallet.work, reload },
    });
    const moving = wallet.startMove();
    await vi.advanceTimersByTimeAsync(0);
    expect(wallet.steps).toEqual(["melt sent"]);

    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "linky.logoutPending",
        newValue: "1",
      }),
    );
    await vi.advanceTimersByTimeAsync(29_999);
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(reload).toHaveBeenCalledOnce();
    expect(wallet.restart).not.toHaveBeenCalled();

    wallet.answerMelt();
    await moving;
    expect(wallet.steps).toEqual(["melt sent", "claim minted refused"]);
    await vi.waitFor(() => expect(wallet.restart).toHaveBeenCalledOnce());
  });
});
