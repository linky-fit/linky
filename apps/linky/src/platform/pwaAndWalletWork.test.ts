// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWebLocks } from "../../test/webLocks";
import { makeTabLock, makeWalletWork } from "./walletWork";

const flush = () => new Promise((r) => setTimeout(r, 0));
const loadPwa = async () => (vi.resetModules(), import("./pwaUpdate.web"));

describe("pwaUpdate, walletWork, and tabLock", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.stubGlobal("location", { pathname: "/", reload: vi.fn() });
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("holds updates for local & cross-tab wallet work, handles re-entrant locks, bfcache, and pending wipes", async () => {
    const pwa = await loadPwa();
    const updateSW = vi.fn(async () => {});
    pwa.recordPwaRegistered(updateSW);
    let d1 = () => {};
    let d2 = () => {};
    pwa.deferPwaUpdateWhile(new Promise<void>((r) => (d1 = r)));
    const applied = pwa.applyPwaUpdate();
    await Promise.resolve();
    expect(updateSW).not.toHaveBeenCalled();
    pwa.deferPwaUpdateWhile(new Promise<void>((r) => (d2 = r)));
    d1();
    await Promise.resolve();
    expect(updateSW).not.toHaveBeenCalled();
    d2();
    await applied;
    expect(updateSW).toHaveBeenCalledWith(true);

    localStorage.clear();
    let held = false;
    let lockP: Promise<void> | null = null;
    vi.stubGlobal("navigator", {
      locks: {
        request: vi.fn(
          (_n: string, opts: { mode?: string }, cb: () => Promise<void>) => {
            expect(opts.mode).toBe("shared");
            held = true;
            return (lockP = Promise.resolve(cb()).finally(
              () => (held = false),
            ));
          },
        ),
      },
    });
    const pwa2 = await loadPwa();
    const r1 = await pwa2.acquireWalletWorkGuard();
    localStorage.setItem("linky.evolu.wipePending.v1", "{}");
    const r2 = await pwa2.acquireWalletWorkGuard();
    localStorage.clear();
    expect(navigator.locks.request).toHaveBeenCalledTimes(1);
    r1();
    expect(held).toBe(true);
    r2();
    await lockP;
    expect(held).toBe(false);

    const stale = await pwa2.acquireWalletWorkGuard();
    window.dispatchEvent(
      new PageTransitionEvent("pagehide", { persisted: true }),
    );
    await lockP;
    expect(held).toBe(false);
    const fresh = await pwa2.acquireWalletWorkGuard();
    stale();
    expect(held).toBe(true);
    fresh();
    await lockP;
    expect(held).toBe(false);

    let sig: AbortSignal | undefined;
    let lateGrant: () => Promise<void> | void = () => {};
    vi.stubGlobal("navigator", {
      locks: {
        request: vi.fn(
          (
            _n: string,
            opts: { signal?: AbortSignal },
            cb: () => Promise<void> | void,
          ) => {
            sig = opts.signal;
            lateGrant = cb;
            return new Promise<void>(() => {});
          },
        ),
      },
    });
    const pending = pwa2.acquireWalletWorkGuard();
    window.dispatchEvent(
      new PageTransitionEvent("pagehide", { persisted: true }),
    );
    expect(sig?.aborted).toBe(true);
    lateGrant();
    await expect(pending).rejects.toThrow("back-forward cache");

    localStorage.setItem("linky.evolu.wipePending.v1", "{}");
    await expect(pwa2.acquireWalletWorkGuard()).rejects.toThrow(
      "Local database wipe is pending",
    );
    localStorage.clear();

    const locks = makeWebLocks();
    vi.stubGlobal("navigator", { locks });
    const relOther = await locks.holdInAnotherTab("linky.walletWork", "shared");
    const pwa3 = await loadPwa();
    const up3 = vi.fn(async () => {});
    pwa3.recordPwaRegistered(up3);
    pwa3.holdUpdatesForWalletWorkInEveryTab();
    const app3 = pwa3.applyPwaUpdate();
    await new Promise((r) => setTimeout(r, 10));
    expect(up3).not.toHaveBeenCalled();
    relOther();
    await app3;
    expect(up3).toHaveBeenCalledWith(true);
    const late = vi.fn();
    void locks.request("linky.walletWork", { mode: "shared" }, late);
    await new Promise((r) => setTimeout(r, 10));
    expect(late).not.toHaveBeenCalled();
  });

  it("defers restart in makeWalletWork, skips overlapping tabLock keys, and coordinates exclusive wipes", async () => {
    const restart = vi.fn();
    const work = makeWalletWork(restart);
    const rel = await work.acquireWalletWorkGuard();
    let done = () => {};
    work.deferUpdateWhile(new Promise((r) => (done = r)));
    work.reload();
    await expect(work.acquireWalletWorkGuard()).rejects.toThrow("restarting");
    rel();
    await flush();
    expect(restart).not.toHaveBeenCalled();
    done();
    await flush();
    expect(restart).toHaveBeenCalledOnce();

    const lock = makeTabLock();
    let doneLock = () => {};
    const first = lock({
      key: "sweep",
      ttlMs: 1_000,
      fn: () => new Promise<string>((r) => (doneLock = () => r("first"))),
    });
    expect(
      await lock({ key: "sweep", ttlMs: 1_000, fn: async () => "second" }),
    ).toBeUndefined();
    expect(
      await lock({ key: "other", ttlMs: 1_000, fn: async () => "other" }),
    ).toBe("other");
    doneLock();
    expect(await first).toBe("first");

    const locks = makeWebLocks();
    const restart2 = vi.fn();
    const w2 = makeWalletWork(
      restart2,
      () => {},
      () =>
        new Promise<() => void>((granted) => {
          void locks.request("linky.walletWork", { mode: "shared" }, () => {
            let r = () => {};
            const h = new Promise<void>((res) => (r = res));
            granted(r);
            return h;
          });
        }),
    );
    const relWipe = await locks.holdInAnotherTab(
      "linky.walletWork",
      "exclusive",
    );
    let started = false;
    const acq = w2.acquireWalletWorkGuard().then((r) => ((started = true), r));
    await flush();
    expect(started).toBe(false);
    relWipe();
    const r2 = await acq;
    const wipe = vi.fn();
    void locks.request("linky.walletWork", { mode: "exclusive" }, wipe);
    w2.reload();
    await flush();
    expect(wipe).not.toHaveBeenCalled();
    r2();
    await flush();
    expect(wipe).toHaveBeenCalledOnce();
    expect(restart2).toHaveBeenCalledOnce();
  });
});
