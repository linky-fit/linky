import { LeaseId, type KeyValueStoreService } from "@linky-fit/linkshu";
import {
  makeStorageKeyValueStore,
  storageLeases,
  type AcquireWalletWorkGuard,
  type Leases,
  type SyncStorage,
} from "@linky-fit/linky-core/platform/storageKeyValueStore";
import { Effect } from "effect";
import { canLockAcrossTabs, safeLocalStorageKeys } from "./browserStorage.web";

export interface LeaseLocks {
  readonly request: (
    name: string,
    options: { readonly ifAvailable: true },
    callback: (lock: Lock | null) => Promise<void> | undefined,
  ) => Promise<void>;
}

const webLockLeases = (locks: LeaseLocks): Leases => {
  const held = new Map<
    LeaseId,
    { key: string; release: () => void; released: Promise<void> }
  >();
  return {
    tryAcquireLease: (key) =>
      Effect.callback<LeaseId | null>((resume) => {
        const lease = LeaseId.make(crypto.randomUUID());
        const req = locks.request(
          `linky.linkshu.lease.${key}`,
          { ifAvailable: true },
          (lock) =>
            lock === null
              ? (resume(Effect.succeed(null)), undefined)
              : new Promise<void>((release) => {
                  held.set(lease, { key, release, released: req });
                  resume(Effect.succeed(lease));
                }),
        );
        req.then(
          () => held.delete(lease),
          () => {
            held.delete(lease);
            resume(Effect.succeed(null));
          },
        );
      }),
    renewLease: () => Effect.void,
    releaseLease: (key, lease) =>
      Effect.suspend(() => {
        const e = held.get(lease);
        if (e?.key !== key) return Effect.void;
        e.release();
        return Effect.promise(() => e.released);
      }),
  };
};

const localStorageSync: SyncStorage = {
  getItem: (k) => localStorage.getItem(k),
  setItem: (k, v) => localStorage.setItem(k, v),
  removeItem: (k) => localStorage.removeItem(k),
  keys: safeLocalStorageKeys,
};

export const browserLeaseLocks = (): LeaseLocks | null =>
  canLockAcrossTabs() ? navigator.locks : null;

export const makeLocalStorageKeyValueStore = (
  locks: LeaseLocks | null,
  acquireGuard: AcquireWalletWorkGuard,
): KeyValueStoreService =>
  makeStorageKeyValueStore({
    storage: localStorageSync,
    leases: locks ? webLockLeases(locks) : storageLeases(localStorageSync),
    acquireGuard,
  });
