// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWebLocks } from "../../test/webLocks";

const loadPwaUpdate = async () => {
  vi.resetModules();
  return import("./pwaUpdate.web");
};

describe("pwaUpdate", () => {
  beforeEach(() => {
    // Fake but running in real time, so afterEach clears an update's reload fallback before it reaches the next test's location.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.stubGlobal("location", { pathname: "/", reload: vi.fn() });
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("holds the update back until all deferred wallet work, including work queued meanwhile, settles", async () => {
    const pwaUpdate = await loadPwaUpdate();
    const updateSW = vi.fn(() => Promise.resolve());
    pwaUpdate.recordPwaRegistered(updateSW);
    let finishReceive = (): void => undefined;
    pwaUpdate.deferPwaUpdateWhile(
      new Promise<void>((resolve) => {
        finishReceive = resolve;
      }),
    );

    const applied = pwaUpdate.applyPwaUpdate();
    await Promise.resolve();
    expect(updateSW).not.toHaveBeenCalled();

    let finishQueued = (): void => undefined;
    pwaUpdate.deferPwaUpdateWhile(
      new Promise<void>((resolve) => {
        finishQueued = resolve;
      }),
    );
    finishReceive();
    await Promise.resolve();
    await Promise.resolve();
    expect(updateSW).not.toHaveBeenCalled();

    finishQueued();
    await applied;
    expect(updateSW).toHaveBeenCalledWith(true);
  });

  it("acquires the shared wallet-work lock before resolving, releases on persisted pagehide, and rejects during a pending wipe", async () => {
    localStorage.clear();
    let lockHeld = false;
    let lockPromise: Promise<void> | null = null;
    vi.stubGlobal("navigator", {
      locks: {
        request: vi.fn(
          (
            _name: string,
            options: { readonly mode?: string },
            callback: () => Promise<void>,
          ) => {
            expect(options.mode).toBe("shared");
            lockHeld = true;
            lockPromise = Promise.resolve(callback()).finally(() => {
              lockHeld = false;
            });
            return lockPromise;
          },
        ),
      },
    });
    const pwaUpdate = await loadPwaUpdate();
    const release = await pwaUpdate.acquireWalletWorkGuard();
    expect(lockHeld).toBe(true);
    // Nested guard in the same tab reuses the shared lock without requesting a
    // second lock, even if a wipe starts meanwhile so in-flight work finishes.
    localStorage.setItem(
      "linky.evolu.wipePending.v1",
      JSON.stringify({ ownerId: "o", token: "t" }),
    );
    const releaseNested = await pwaUpdate.acquireWalletWorkGuard();
    localStorage.clear();
    expect(navigator.locks.request).toHaveBeenCalledTimes(1);
    release();
    expect(lockHeld).toBe(true);
    releaseNested();
    await lockPromise;
    expect(lockHeld).toBe(false);

    // Persisted pagehide releases the shared lock so bfcache cannot pin a boot wipe,
    // and releasing a stale pre-pagehide handle cannot release a newer lock.
    const staleHandle = await pwaUpdate.acquireWalletWorkGuard();
    expect(lockHeld).toBe(true);
    window.dispatchEvent(
      new PageTransitionEvent("pagehide", { persisted: true }),
    );
    await lockPromise;
    expect(lockHeld).toBe(false);

    const freshHandle = await pwaUpdate.acquireWalletWorkGuard();
    expect(lockHeld).toBe(true);
    staleHandle();
    expect(lockHeld).toBe(true);
    freshHandle();
    await lockPromise;
    expect(lockHeld).toBe(false);

    // Persisted pagehide while a lock request is still queued aborts the request
    // and rejects even if a late grant callback fires.
    let queuedSignal: AbortSignal | undefined;
    let runLateGrant: () => Promise<void> | void = () => {
      throw new Error("expected queued callback");
    };
    vi.stubGlobal("navigator", {
      locks: {
        request: vi.fn(
          (
            _name: string,
            options: { readonly mode?: string; readonly signal?: AbortSignal },
            callback: () => Promise<void> | void,
          ) => {
            queuedSignal = options.signal;
            runLateGrant = callback;
            return new Promise<void>(() => {});
          },
        ),
      },
    });
    const pendingGuard = pwaUpdate.acquireWalletWorkGuard();
    window.dispatchEvent(
      new PageTransitionEvent("pagehide", { persisted: true }),
    );
    expect(queuedSignal?.aborted).toBe(true);
    runLateGrant();
    await expect(pendingGuard).rejects.toThrow("back-forward cache");

    // Pending wipe rejects new wallet work before entering the operation body.
    localStorage.setItem(
      "linky.evolu.wipePending.v1",
      JSON.stringify({ ownerId: "o", token: "t" }),
    );
    await expect(pwaUpdate.acquireWalletWorkGuard()).rejects.toThrow(
      "Local database wipe is pending",
    );
    localStorage.clear();
  });

  describe("with wallet work running in another tab", () => {
    const setup = async () => {
      const locks = makeWebLocks();
      vi.stubGlobal("navigator", { locks });
      const releaseOtherTab = await locks.holdInAnotherTab(
        "linky.walletWork",
        "shared",
      );
      const pwaUpdate = await loadPwaUpdate();
      const updateSW = vi.fn(() => Promise.resolve());
      pwaUpdate.recordPwaRegistered(updateSW);
      return { locks, pwaUpdate, releaseOtherTab, updateSW };
    };

    it("holds the Expo app's update back until that work finishes, and keeps new wallet work out meanwhile", async () => {
      const { locks, pwaUpdate, releaseOtherTab, updateSW } = await setup();
      pwaUpdate.holdUpdatesForWalletWorkInEveryTab();

      const applied = pwaUpdate.applyPwaUpdate();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(updateSW).not.toHaveBeenCalled();

      releaseOtherTab();
      await applied;
      expect(updateSW).toHaveBeenCalledWith(true);
      const lateWork = vi.fn();
      void locks.request("linky.walletWork", { mode: "shared" }, lateWork);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(lateWork).not.toHaveBeenCalled();
    });

    it("lets the next try take wallet work back when applying the update fails", async () => {
      const { locks, pwaUpdate, releaseOtherTab, updateSW } = await setup();
      pwaUpdate.holdUpdatesForWalletWorkInEveryTab();
      updateSW.mockRejectedValueOnce(new Error("update failed"));
      releaseOtherTab();

      await pwaUpdate.applyPwaUpdate();
      const work = vi.fn();
      await locks.request("linky.walletWork", { mode: "shared" }, work);
      expect(work).toHaveBeenCalled();
    });
  });

  describe("the Expo app's wallet guard once this page asked to reload", () => {
    const setup = async () => {
      const locks = makeWebLocks();
      vi.stubGlobal("navigator", { locks });
      const pwaUpdate = await loadPwaUpdate();
      const { makeWalletWork } = await import("./walletWork");
      const walletWork = makeWalletWork(
        () => {},
        pwaUpdate.deferPwaUpdateWhile,
        pwaUpdate.acquireWalletWorkGuardUnlessReloading,
      );
      return { locks, pwaUpdate, walletWork };
    };

    it("refuses a payment asked for after the reload", async () => {
      const { pwaUpdate, walletWork } = await setup();
      pwaUpdate.reloadAfterWalletWork();
      await vi.waitFor(() => expect(location.reload).toHaveBeenCalled());

      await expect(walletWork.acquireWalletWorkGuard()).rejects.toThrow(
        "The page is reloading",
      );
    });

    it("refuses a payment queued for the lock when the reload is asked before the lock comes, and lets the lock go", async () => {
      const { locks, pwaUpdate, walletWork } = await setup();
      const releaseUpdate = await locks.holdInAnotherTab(
        "linky.walletWork",
        "exclusive",
      );
      const queued = walletWork.acquireWalletWorkGuard();
      pwaUpdate.reloadAfterWalletWork();
      await vi.waitFor(() => expect(location.reload).toHaveBeenCalled());

      releaseUpdate();
      await expect(queued).rejects.toThrow("The page is reloading");
      const next = vi.fn();
      await locks.request("linky.walletWork", { mode: "exclusive" }, next);
      expect(next).toHaveBeenCalledOnce();
    });
  });
});
