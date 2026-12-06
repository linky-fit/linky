import {
  makeStorageKeyValueStore,
  type SyncStorage,
} from "@linky-fit/linky-core/platform/storageKeyValueStore";
import { Effect } from "effect";
import { vi } from "vitest";
import { makeWalletWork } from "../src/platform/walletWork";

const memoryStorage = (): SyncStorage => {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    keys: () => [...items.keys()],
  };
};

/**
 * The app's wallet work over the wallet store whose leases take its guard, as
 * the ports wire them, and a move between mints: it melts at the source under
 * one lease and, once the melt is answered, claims at the target under the
 * target's counter lease.
 */
export const walletWithMove = () => {
  const restart = vi.fn();
  const work = makeWalletWork(restart);
  const store = makeStorageKeyValueStore({
    storage: memoryStorage(),
    acquireGuard: work.acquireWalletWorkGuard,
  });
  const steps: string[] = [];
  const underLease = async (key: string, done: string) => {
    const lease = await Effect.runPromise(store.tryAcquireLease(key, 60_000));
    steps.push(lease === null ? `${done} refused` : done);
    if (lease !== null) await Effect.runPromise(store.releaseLease(key, lease));
  };
  let answerMelt = () => {};
  const meltAnswered = new Promise<void>((resolve) => (answerMelt = resolve));
  const startMove = async () => {
    const release = await work.acquireWalletWorkGuard();
    try {
      await underLease("linkshu.melt.source-quote", "melt sent");
      await meltAnswered;
      await underLease("linkshu.detCounterLock.target", "claim minted");
    } finally {
      release();
    }
  };
  return { restart, work, steps, startMove, answerMelt };
};
