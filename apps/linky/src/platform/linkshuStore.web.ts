import { LeaseId } from "@linky-fit/linkshu";
import type { KeyValueStoreService } from "@linky-fit/linkshu";
import {
  makeStorageKeyValueStore,
  storageLeases,
  type AcquireWalletWorkGuard,
  type Leases,
  type SyncStorage,
} from "@linky-fit/linky-core/platform/storageKeyValueStore";
import { Effect } from "effect";
import { canLockAcrossTabs } from "./browserStorage.web";

/**
 * Linkshu's `KeyValueStore` over localStorage. A lease is a Web Lock held
 * until `releaseLease` or the tab closing, so two tabs or workers of the
 * origin never both hold one, and it ignores the TTL. Without Web Locks
 * (insecure origins, browsers before 2022) it falls back to the storage
 * leases, which two tabs can both claim: localStorage writes reach other tabs
 * late.
 */

/** The part of the Web Locks API (`navigator.locks`) a lease needs. */
export interface LeaseLocks {
  readonly request: (
    name: string,
    options: { readonly ifAvailable: true },
    callback: (lock: Lock | null) => Promise<void> | undefined,
  ) => Promise<void>;
}

const LEASE_LOCK_PREFIX = "linky.linkshu.lease.";

const webLockLeases = (locks: LeaseLocks): Leases => {
  const held = new Map<
    LeaseId,
    { key: string; release: () => void; released: Promise<void> }
  >();
  return {
    tryAcquireLease: (key) =>
      Effect.callback<LeaseId | null>((resume) => {
        const lease = LeaseId.make(crypto.randomUUID());
        const request = locks.request(
          LEASE_LOCK_PREFIX + key,
          { ifAvailable: true },
          (lock) => {
            if (lock === null) {
              resume(Effect.succeed(null));
              return undefined;
            }
            // The lock is held until this promise settles.
            return new Promise<void>((release) => {
              held.set(lease, { key, release, released: request });
              resume(Effect.succeed(lease));
            });
          },
        );
        const forget = () => held.delete(lease);
        request.then(forget, () => {
          forget();
          // A refused request (a document that is not fully active) grants nothing.
          resume(Effect.succeed(null));
        });
      }),

    renewLease: () => Effect.void,

    // Resolves once the lock is free, so the next claim in this tab wins.
    releaseLease: (key, lease) =>
      Effect.suspend(() => {
        const entry = held.get(lease);
        if (entry?.key !== key) return Effect.void;
        entry.release();
        return Effect.promise(() => entry.released);
      }),
  };
};

// Raw localStorage, so a refused write throws instead of being dropped.
const localStorageSync: SyncStorage = {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: (key) => localStorage.removeItem(key),
  keys: () => {
    const keys: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key !== null) keys.push(key);
    }
    return keys;
  },
};

export const browserLeaseLocks = (): LeaseLocks | null =>
  canLockAcrossTabs() ? navigator.locks : null;

export const makeLocalStorageKeyValueStore = (
  locks: LeaseLocks | null,
  acquireGuard: AcquireWalletWorkGuard,
): KeyValueStoreService =>
  makeStorageKeyValueStore({
    storage: localStorageSync,
    leases:
      locks === null ? storageLeases(localStorageSync) : webLockLeases(locks),
    acquireGuard,
  });
