import { describe, expect, it, vi } from "vitest";
import { makeTabLock, makeWalletWork } from "./walletWork";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("makeWalletWork", () => {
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

  it("holds back a service worker update with every piece of wallet work", async () => {
    const holdBack = vi.fn();
    const work = makeWalletWork(() => {}, holdBack);
    const payment = Promise.resolve();
    work.deferUpdateWhile(payment);
    await work.acquireWalletWorkGuard();

    expect(holdBack).toHaveBeenCalledTimes(2);
    expect(holdBack).toHaveBeenCalledWith(payment);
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

  it("frees the key when the run fails", async () => {
    const withTabLockIfFree = makeTabLock();
    await expect(
      withTabLockIfFree({
        key: "sweep",
        ttlMs: 1_000,
        fn: () => Promise.reject(new Error("mint down")),
      }),
    ).rejects.toThrow("mint down");
    expect(
      await withTabLockIfFree({
        key: "sweep",
        ttlMs: 1_000,
        fn: async () => 1,
      }),
    ).toBe(1);
  });
});
