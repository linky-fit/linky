import {
  makeStorageKeyValueStore,
  type SyncStorage,
} from "@linky-fit/linky-core/platform/storageKeyValueStore";
import { Effect } from "effect";
import { vi } from "vitest";
import { makeWalletWork } from "../src/platform/walletWork";

const memStore = (): SyncStorage => {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    keys: () => [...m.keys()],
  };
};
export const walletWithMove = () => {
  const restart = vi.fn();
  const work = makeWalletWork(restart);
  const store = makeStorageKeyValueStore({
    storage: memStore(),
    acquireGuard: work.acquireWalletWorkGuard,
  });
  const steps: string[] = [];
  const underLease = async (key: string, done: string) => {
    const lease = await Effect.runPromise(store.tryAcquireLease(key, 60_000));
    steps.push(lease === null ? `${done} refused` : done);
    if (lease !== null) await Effect.runPromise(store.releaseLease(key, lease));
  };
  let answerMelt = () => {};
  const meltAnswered = new Promise<void>((r) => (answerMelt = r));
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
