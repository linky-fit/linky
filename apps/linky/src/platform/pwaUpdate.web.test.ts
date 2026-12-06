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

  it("clears and suppresses the prompt until the accepted update reloads", async () => {
    vi.useFakeTimers();
    const pwaUpdate = await loadPwaUpdate();
    const values: boolean[] = [];

    pwaUpdate.subscribePwaNeedRefresh((value) => {
      values.push(value);
    });

    pwaUpdate.markPwaNeedRefresh(true);
    pwaUpdate.recordPwaRegistered(() => Promise.resolve());

    await pwaUpdate.applyPwaUpdate();
    pwaUpdate.markPwaNeedRefresh(true);

    expect(values).toEqual([false, true, false]);

    pwaUpdate.recordPwaControllerChange();
    pwaUpdate.markPwaNeedRefresh(true);

    expect(values).toEqual([false, true, false]);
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

  describe("on a path other than /", () => {
    const stubPage = () => {
      const location = {
        origin: "https://app.linky.fit",
        pathname: "/contacts",
        search: "?tab=1",
        hash: "#top",
        reload: vi.fn(),
        replace: vi.fn(),
      };
      vi.stubGlobal("location", location);
      return location;
    };
    const reloads = (location: ReturnType<typeof stubPage>) =>
      location.reload.mock.calls.length + location.replace.mock.calls.length;

    const reloadOn = async (status: number | null) => {
      const location = stubPage();
      const fetch = vi.fn<typeof globalThis.fetch>(() =>
        status === null
          ? Promise.reject(new TypeError("offline"))
          : Promise.resolve(new Response(null, { status })),
      );
      vi.stubGlobal("fetch", fetch);
      const pwaUpdate = await loadPwaUpdate();
      pwaUpdate.reloadAfterWalletWork();
      await vi.waitFor(() => expect(reloads(location)).toBe(1));
      expect(fetch).toHaveBeenCalledWith(
        "https://app.linky.fit/contacts",
        expect.objectContaining({
          method: "HEAD",
          cache: "no-store",
          redirect: "manual",
        }),
      );
      return location;
    };

    it("reloads there when the server serves it", async () => {
      expect((await reloadOn(200)).reload).toHaveBeenCalled();
    });

    it("reloads there on a redirect, which it does not follow", async () => {
      expect((await reloadOn(302)).reload).toHaveBeenCalled();
    });

    it("reloads there when the server cannot be asked, so the worker answers offline", async () => {
      expect((await reloadOn(null)).reload).toHaveBeenCalled();
    });

    it("opens / when the server answers 404, as a rolled-back Vite deployment does", async () => {
      expect((await reloadOn(404)).replace).toHaveBeenCalledWith("/");
    });

    it("reloads there once the server has not answered for 3 s", async () => {
      vi.useFakeTimers();
      const location = stubPage();
      vi.stubGlobal(
        "fetch",
        vi.fn<typeof globalThis.fetch>(
          (_url, init) =>
            new Promise((_resolve, reject) =>
              init?.signal?.addEventListener("abort", () =>
                reject(new DOMException("aborted", "AbortError")),
              ),
            ),
        ),
      );
      const pwaUpdate = await loadPwaUpdate();
      pwaUpdate.reloadAfterWalletWork();
      await vi.advanceTimersByTimeAsync(2_900);
      expect(reloads(location)).toBe(0);
      await vi.advanceTimersByTimeAsync(200);
      expect(location.reload).toHaveBeenCalledTimes(1);
      expect(location.replace).not.toHaveBeenCalled();
    });
  });

  it("waits past 5s for live wallet work in applyPwaUpdate and reloadAfterWalletWork", async () => {
    vi.useFakeTimers();
    const pwaUpdate = await loadPwaUpdate();
    const updateSW = vi.fn(() => Promise.resolve());
    pwaUpdate.recordPwaRegistered(updateSW);
    let finishMelt = (): void => undefined;
    pwaUpdate.deferPwaUpdateWhile(
      new Promise<void>((resolve) => {
        finishMelt = resolve;
      }),
    );

    const applied = pwaUpdate.applyPwaUpdate();
    pwaUpdate.reloadAfterWalletWork();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(updateSW).not.toHaveBeenCalled();
    expect(location.reload).not.toHaveBeenCalled();

    finishMelt();
    await applied;
    expect(updateSW).toHaveBeenCalledWith(true);
    expect(location.reload).toHaveBeenCalledTimes(1);
  });

  it("waits past 15s while the database worker stays alive, even across repeated reload calls", async () => {
    vi.useFakeTimers();
    const pwaUpdate = await loadPwaUpdate();
    let finishMelt = (): void => undefined;
    pwaUpdate.deferPwaUpdateWhile(
      new Promise<void>((resolve) => {
        finishMelt = resolve;
      }),
    );

    const alive = vi.fn(() => Promise.resolve(true));
    pwaUpdate.reloadAfterWalletWorkWhileWorkerAlive(alive);
    pwaUpdate.reloadAfterWalletWorkWhileWorkerAlive(alive);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(location.reload).not.toHaveBeenCalled();

    finishMelt();
    await vi.advanceTimersByTimeAsync(0);
    expect(location.reload).toHaveBeenCalledTimes(1);
  });

  it("reloads when a silent worker probe times out, even if an unbounded reload is already waiting", async () => {
    vi.useFakeTimers();
    const pwaUpdate = await loadPwaUpdate();
    pwaUpdate.deferPwaUpdateWhile(new Promise<void>(() => {}));

    pwaUpdate.reloadAfterWalletWork();
    pwaUpdate.reloadAfterWalletWorkWhileWorkerAlive(
      (timeoutMs) =>
        new Promise<boolean>((resolve) => {
          setTimeout(() => resolve(false), timeoutMs);
        }),
    );
    await vi.advanceTimersByTimeAsync(9_999);
    expect(location.reload).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(location.reload).toHaveBeenCalledTimes(1);
  });

  it("still reloads if the worker probe throws synchronously or rejects", async () => {
    vi.useFakeTimers();
    const pwaUpdate = await loadPwaUpdate();
    pwaUpdate.deferPwaUpdateWhile(new Promise<void>(() => {}));

    pwaUpdate.reloadAfterWalletWorkWhileWorkerAlive(() => {
      throw new Error("closed port");
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(location.reload).toHaveBeenCalledTimes(1);
  });

  it("reloads once a live worker later goes silent mid-payment", async () => {
    vi.useFakeTimers();
    const pwaUpdate = await loadPwaUpdate();
    pwaUpdate.deferPwaUpdateWhile(new Promise<void>(() => {}));

    let workerAlive = true;
    pwaUpdate.reloadAfterWalletWorkWhileWorkerAlive((timeoutMs) =>
      workerAlive
        ? Promise.resolve(true)
        : new Promise<boolean>((resolve) => {
            setTimeout(() => resolve(false), timeoutMs);
          }),
    );
    await vi.advanceTimersByTimeAsync(7_000);
    expect(location.reload).not.toHaveBeenCalled();

    workerAlive = false;
    await vi.advanceTimersByTimeAsync(13_000);
    expect(location.reload).toHaveBeenCalledTimes(1);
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

  it("defers the 1.5s applyPwaUpdate fallback reload when wallet work starts during activation", async () => {
    vi.useFakeTimers();
    const pwaUpdate = await loadPwaUpdate();
    pwaUpdate.recordPwaRegistered(() => Promise.resolve());

    await pwaUpdate.applyPwaUpdate();

    let finishPayment = (): void => undefined;
    pwaUpdate.deferPwaUpdateWhile(
      new Promise<void>((resolve) => {
        finishPayment = resolve;
      }),
    );

    await vi.advanceTimersByTimeAsync(10_000);
    expect(location.reload).not.toHaveBeenCalled();

    finishPayment();
    await vi.advanceTimersByTimeAsync(0);
    expect(location.reload).toHaveBeenCalledTimes(1);
  });

  it("defers the catch-path reload if wallet work starts while updateSW rejects", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const pwaUpdate = await loadPwaUpdate();
    let rejectUpdate: (error: Error) => void = () => undefined;
    pwaUpdate.recordPwaRegistered(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectUpdate = reject;
        }),
    );

    const applied = pwaUpdate.applyPwaUpdate();
    await Promise.resolve();

    let finishPayment = (): void => undefined;
    pwaUpdate.deferPwaUpdateWhile(
      new Promise<void>((resolve) => {
        finishPayment = resolve;
      }),
    );

    rejectUpdate(new Error("sw failed"));
    await applied;
    expect(warn).toHaveBeenCalled();
    expect(location.reload).not.toHaveBeenCalled();

    finishPayment();
    await vi.advanceTimersByTimeAsync(0);
    expect(location.reload).toHaveBeenCalledTimes(1);
  });

  const stubSwController = (clientCount: number) => {
    vi.stubGlobal("navigator", {
      serviceWorker: {
        controller: {
          postMessage: (_message: unknown, transfer: Transferable[]) => {
            const port = transfer[0];
            if (port instanceof MessagePort) {
              port.postMessage({ count: clientCount });
            }
          },
        },
      },
    });
  };

  it("auto-applies a startup update when this tab is the only client", async () => {
    stubSwController(1);
    const pwaUpdate = await loadPwaUpdate();
    const values: boolean[] = [];
    const updateSW = vi.fn(() => Promise.resolve());

    pwaUpdate.subscribePwaNeedRefresh((value) => {
      values.push(value);
    });
    pwaUpdate.recordPwaRegistered(updateSW);

    await pwaUpdate.handlePwaUpdateAvailable({ applyAtOnce: false });

    expect(updateSW).toHaveBeenCalledWith(true);
    expect(values).toEqual([false]);
  });

  it("shows the prompt instead of auto-applying when other tabs are open", async () => {
    stubSwController(2);
    const pwaUpdate = await loadPwaUpdate();
    const values: boolean[] = [];
    const updateSW = vi.fn(() => Promise.resolve());

    pwaUpdate.subscribePwaNeedRefresh((value) => {
      values.push(value);
    });
    pwaUpdate.recordPwaRegistered(updateSW);

    await pwaUpdate.handlePwaUpdateAvailable({ applyAtOnce: false });

    expect(updateSW).not.toHaveBeenCalled();
    expect(values).toEqual([false, true]);
  });

  it("shows the prompt when the client count is unknown", async () => {
    vi.stubGlobal("navigator", {});
    const pwaUpdate = await loadPwaUpdate();
    const values: boolean[] = [];
    const updateSW = vi.fn(() => Promise.resolve());

    pwaUpdate.subscribePwaNeedRefresh((value) => {
      values.push(value);
    });
    pwaUpdate.recordPwaRegistered(updateSW);

    await pwaUpdate.handlePwaUpdateAvailable({ applyAtOnce: false });

    expect(updateSW).not.toHaveBeenCalled();
    expect(values).toEqual([false, true]);
  });

  it("shows the prompt once the user has interacted", async () => {
    stubSwController(1);
    const pwaUpdate = await loadPwaUpdate();
    const values: boolean[] = [];
    const updateSW = vi.fn(() => Promise.resolve());

    pwaUpdate.subscribePwaNeedRefresh((value) => {
      values.push(value);
    });
    pwaUpdate.recordPwaRegistered(updateSW);
    window.dispatchEvent(new Event("pointerdown"));

    await pwaUpdate.handlePwaUpdateAvailable({ applyAtOnce: false });

    expect(updateSW).not.toHaveBeenCalled();
    expect(values).toEqual([false, true]);
  });

  it("shows the prompt after the startup window has passed", async () => {
    stubSwController(1);
    const pwaUpdate = await loadPwaUpdate();
    const values: boolean[] = [];
    const updateSW = vi.fn(() => Promise.resolve());

    pwaUpdate.subscribePwaNeedRefresh((value) => {
      values.push(value);
    });
    pwaUpdate.recordPwaRegistered(updateSW);
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 60_000);

    await pwaUpdate.handlePwaUpdateAvailable({ applyAtOnce: false });

    expect(updateSW).not.toHaveBeenCalled();
    expect(values).toEqual([false, true]);
  });

  it("silently applies development updates after interaction with multiple tabs", async () => {
    stubSwController(2);
    const pwaUpdate = await loadPwaUpdate();
    const values: boolean[] = [];
    const updateSW = vi.fn(() => Promise.resolve());
    pwaUpdate.subscribePwaNeedRefresh((value) => values.push(value));
    pwaUpdate.recordPwaRegistered(updateSW);
    window.dispatchEvent(new Event("pointerdown"));
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 60_000);

    await pwaUpdate.handlePwaUpdateAvailable({ applyAtOnce: true });

    expect(updateSW).toHaveBeenCalledWith(true);
    expect(values).toEqual([false]);
  });

  it("keeps the prompt available when applying the update fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const pwaUpdate = await loadPwaUpdate();
    const values: boolean[] = [];

    pwaUpdate.subscribePwaNeedRefresh((value) => {
      values.push(value);
    });

    pwaUpdate.markPwaNeedRefresh(true);
    pwaUpdate.recordPwaRegistered(() => Promise.reject(new Error("boom")));

    await pwaUpdate.applyPwaUpdate();

    expect(values).toEqual([false, true, false, true]);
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

    it("applies the Vite app's update without waiting for it", async () => {
      const { pwaUpdate, updateSW } = await setup();

      await pwaUpdate.applyPwaUpdate();
      expect(updateSW).toHaveBeenCalledWith(true);
    });
  });

  it("reloads into an accepted update when this tab starts wallet work right after", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("navigator", { locks: makeWebLocks() });
    const pwaUpdate = await loadPwaUpdate();
    const { makeWalletWork } = await import("./walletWork");
    const walletWork = makeWalletWork(
      () => location.reload(),
      pwaUpdate.deferPwaUpdateWhile,
      pwaUpdate.acquireWalletWorkGuard,
    );
    pwaUpdate.recordPwaRegistered(() => Promise.resolve());
    pwaUpdate.holdUpdatesForWalletWorkInEveryTab();

    await pwaUpdate.applyPwaUpdate();
    const payment = walletWork.acquireWalletWorkGuard();
    await vi.advanceTimersByTimeAsync(2_000);

    expect(location.reload).toHaveBeenCalledOnce();
    void payment;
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
