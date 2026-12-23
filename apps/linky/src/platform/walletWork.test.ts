import { describe, expect, it, vi } from "vitest";
import { makeTabLock, makeWalletWork } from "./walletWork";
import { makeWebLocks } from "../../test/webLocks";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("makeWalletWork", () => {
  it("pauses only an idle wallet and refuses new leases through deletion", async () => {
    const work = makeWalletWork(vi.fn());
    const release = await work.acquireWalletWorkGuard();
    expect(work.pauseWalletWork).toThrow();
    release();
    await work.walletWorkSettled();
    const resume = work.pauseWalletWork();
    await expect(work.acquireWalletWorkGuard()).rejects.toThrow();
    resume();
    (await work.acquireWalletWorkGuard())();
  });

  it("restarts once the running wallet work settles", async () => {
    const restart = vi.fn();
    const work = makeWalletWork(restart);
    const release = await work.acquireWalletWorkGuard();
    let finishPayment = () => {};
    work.deferUpdateWhile(new Promise((resolve) => (finishPayment = resolve)));

    work.reload();
    await flush();
    expect(restart).not.toHaveBeenCalled();

    release();
    await flush();
    expect(restart).not.toHaveBeenCalled();

    finishPayment();
    await flush();
    expect(restart).toHaveBeenCalledOnce();
  });

  it("refuses new wallet work while a restart is pending", async () => {
    const work = makeWalletWork(() => {});
    const release = await work.acquireWalletWorkGuard();
    work.reload();

    await expect(work.acquireWalletWorkGuard()).rejects.toThrow("restarting");
    release();
  });
});

describe("makeTabLock", () => {
  it("skips a run while one under the same key is going on", async () => {
    const withTabLockIfFree = makeTabLock();
    let finish = () => {};
    const first = withTabLockIfFree({
      key: "sweep",
      ttlMs: 1_000,
      fn: () =>
        new Promise<string>((resolve) => (finish = () => resolve("first"))),
    });

    expect(
      await withTabLockIfFree({
        key: "sweep",
        ttlMs: 1_000,
        fn: async () => "second",
      }),
    ).toBeUndefined();
    expect(
      await withTabLockIfFree({
        key: "other",
        ttlMs: 1_000,
        fn: async () => "other",
      }),
    ).toBe("other");

    finish();
    expect(await first).toBe("first");
    expect(
      await withTabLockIfFree({
        key: "sweep",
        ttlMs: 1_000,
        fn: async () => "third",
      }),
    ).toBe("third");
  });
});

describe("makeWalletWork across tabs", () => {
  const sharedLock = (locks: ReturnType<typeof makeWebLocks>) => () =>
    new Promise<() => void>((granted) => {
      void locks.request("linky.walletWork", { mode: "shared" }, () => {
        let release = () => {};
        const held = new Promise<void>((resolve) => (release = resolve));
        granted(release);
        return held;
      });
    });

  it("starts wallet work only once a wipe in another tab lets go, and holds the wipe back while it runs", async () => {
    const locks = makeWebLocks();
    const restart = vi.fn();
    const work = makeWalletWork(restart, () => {}, sharedLock(locks));
    const releaseWipe = await locks.holdInAnotherTab(
      "linky.walletWork",
      "exclusive",
    );

    let started = false;
    const acquiring = work.acquireWalletWorkGuard().then((release) => {
      started = true;
      return release;
    });
    await flush();
    expect(started).toBe(false);

    releaseWipe();
    const release = await acquiring;
    const wipe = vi.fn();
    void locks.request("linky.walletWork", { mode: "exclusive" }, wipe);
    work.reload();
    await flush();
    expect(wipe).not.toHaveBeenCalled();
    expect(restart).not.toHaveBeenCalled();

    release();
    await flush();
    expect(wipe).toHaveBeenCalledOnce();
    expect(restart).toHaveBeenCalledOnce();
  });
});
