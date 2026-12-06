import { holdingWalletWork } from "@linky-fit/linky-core/platform/holdingWalletWork";
import {
  makeStorageKeyValueStore,
  type SyncStorage,
} from "@linky-fit/linky-core/platform/storageKeyValueStore";
import { testPlatformPorts } from "@linky-fit/linky-core/testing/appRegistry";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { makeTabLock, makeWalletWork } from "./walletWork";
import { makeWebLocks } from "../../test/webLocks";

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

const memoryStorage = (): SyncStorage => {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    keys: () => [...items.keys()],
  };
};

/** The app's wallet work over the wallet store whose leases take its continuation, as the ports wire them, with new work already refused. */
const refusedWallet = () => {
  const restart = vi.fn();
  const work = makeWalletWork(restart);
  const store = makeStorageKeyValueStore({
    storage: memoryStorage(),
    acquireGuard: work.continueWalletWork,
  });
  const lease = (key: string) =>
    Effect.runPromise(store.tryAcquireLease(key, 60_000));
  const lifecycle = { ...testPlatformPorts().lifecycle, ...work };
  return { restart, work, lease, lifecycle };
};

describe("wallet work admitted before new work is refused", () => {
  it("takes the leases an admitted payment needs after the refusal and finishes, while a new payment is refused", async () => {
    const { restart, work, lease } = refusedWallet();
    const releasePayment = await work.acquireWalletWorkGuard();
    work.refuseWalletWork();
    work.reload();

    expect(await lease("counter:mint")).not.toBeNull();
    await expect(work.acquireWalletWorkGuard()).rejects.toThrow("restarting");
    await flush();
    expect(restart).not.toHaveBeenCalled();
    releasePayment();
    await flush();
    expect(restart).not.toHaveBeenCalled();
  });

  it("refuses a lease once no admitted work runs", async () => {
    const { work, lease } = refusedWallet();
    work.refuseWalletWork();

    expect(await lease("counter:mint")).toBeNull();
  });

  it("lets a recovery pass that was running finish its melt, and starts none after the refusal", async () => {
    const { work, lease, lifecycle } = refusedWallet();
    let reachTheMelt = () => {};
    const atTheMelt = new Promise<void>((resolve) => (reachTheMelt = resolve));
    const running = holdingWalletWork(lifecycle, async () => {
      await atTheMelt;
      return lease("melt:quote-1");
    });
    await flush();
    work.refuseWalletWork();
    reachTheMelt();
    expect(await running).not.toBeNull();

    const late = vi.fn(async () => "melted");
    await expect(holdingWalletWork(lifecycle, late)).rejects.toThrow(
      "restarting",
    );
    expect(late).not.toHaveBeenCalled();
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

  it("restarts without waiting for work still queued for the lock, which it then refuses", async () => {
    const locks = makeWebLocks();
    const restart = vi.fn();
    const work = makeWalletWork(restart, () => {}, sharedLock(locks));
    const releaseUpdate = await locks.holdInAnotherTab(
      "linky.walletWork",
      "exclusive",
    );

    const queued = work.acquireWalletWorkGuard();
    work.reload();
    await flush();
    expect(restart).toHaveBeenCalledOnce();

    releaseUpdate();
    await expect(queued).rejects.toThrow("The app is restarting");
    const next = vi.fn();
    await locks.request("linky.walletWork", { mode: "exclusive" }, next);
    expect(next).toHaveBeenCalledOnce();
  });

  it("lets a restart go when the lock is refused", async () => {
    const restart = vi.fn();
    const work = makeWalletWork(
      restart,
      () => {},
      () => Promise.reject(new Error("Local database wipe is pending")),
    );

    await expect(work.acquireWalletWorkGuard()).rejects.toThrow(
      "Local database wipe is pending",
    );
    work.reload();
    await flush();
    expect(restart).toHaveBeenCalledOnce();
  });
});
