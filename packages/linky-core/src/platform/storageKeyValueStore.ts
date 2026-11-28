import { LeaseId } from "@linky-fit/linkshu";
import type { KeyValueStoreService } from "@linky-fit/linkshu";
import { Clock, Effect, Result } from "effect";

/**
 * Synchronous device-local storage the wallet store keeps its entries in
 * (localStorage on the web). Unlike `KeyValuePort`, a refused write throws,
 * so the wallet never believes a counter was saved when it was not.
 */
export interface SyncStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
  readonly removeItem: (key: string) => void;
  readonly keys: () => ReadonlyArray<string>;
}

/** The lease half of linkshu's `KeyValueStore`. */
export type Leases = Pick<
  KeyValueStoreService,
  "tryAcquireLease" | "renewLease" | "releaseLease"
>;

/** Takes the shared wallet-work guard; rejects when wallet work must not start. */
export type AcquireWalletWorkGuard = () => Promise<() => void>;

// The prefixes keep values and lease records apart, so a lease never collides with a value of its key.
const VALUE_KEY_PREFIX = "linky.linkshu.value.";
const LEASE_KEY_PREFIX = "linky.linkshu.lease.";

interface LeaseRecord {
  readonly expiresAtMs: number;
  readonly lease: string;
}

const isLeaseRecord = (value: unknown): value is LeaseRecord =>
  typeof value === "object" &&
  value !== null &&
  typeof Reflect.get(value, "lease") === "string" &&
  typeof Reflect.get(value, "expiresAtMs") === "number";

/**
 * Leases as records in `storage` that lapse after their TTL unless renewed.
 * Exclusive within one JS context, whose reads and writes here never
 * interleave; two contexts sharing the storage can both claim a key, since it
 * has no compare-and-swap.
 */
export const storageLeases = (storage: SyncStorage): Leases => {
  const read = (storageKey: string): LeaseRecord | null => {
    const raw = storage.getItem(storageKey);
    if (raw === null) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      return isLeaseRecord(parsed) ? parsed : null;
    } catch {
      return null;
    }
  };
  const write = (storageKey: string, record: LeaseRecord): void =>
    storage.setItem(storageKey, JSON.stringify(record));

  return {
    tryAcquireLease: (key, ttlMs) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const storageKey = LEASE_KEY_PREFIX + key;
        const held = read(storageKey);
        if (held !== null && held.expiresAtMs > now) return null;
        const lease = LeaseId.make(crypto.randomUUID());
        write(storageKey, { expiresAtMs: now + ttlMs, lease });
        // Re-reading catches some, not all, other contexts claiming the key at once.
        return read(storageKey)?.lease === lease ? lease : null;
      }),

    renewLease: (key, lease, ttlMs) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const storageKey = LEASE_KEY_PREFIX + key;
        if (read(storageKey)?.lease === lease)
          write(storageKey, { expiresAtMs: now + ttlMs, lease });
      }),

    releaseLease: (key, lease) =>
      Effect.sync(() => {
        const storageKey = LEASE_KEY_PREFIX + key;
        if (read(storageKey)?.lease === lease) storage.removeItem(storageKey);
      }),
  };
};

// Every mint-quote claim (topup, autoswap, melt, envelope) takes a counter
// lease before reserving slots or calling the mint; holding the shared
// wallet-work guard across that lease keeps wipes and reloads from cutting a
// claim off mid-flight without blocking while an unpaid invoice waits.
const withWalletWorkGuard = (
  leases: Leases,
  acquireGuard: AcquireWalletWorkGuard,
): Leases => {
  const guards = new Map<
    LeaseId,
    { readonly key: string; readonly release: () => void }
  >();
  return {
    tryAcquireLease: (key, ttlMs) =>
      Effect.gen(function* () {
        const guard = yield* Effect.result(
          Effect.tryPromise({ try: acquireGuard, catch: (error) => error }),
        );
        if (Result.isFailure(guard)) return null;
        const releaseGuard = guard.success;
        const lease = yield* Effect.catchCause(
          leases.tryAcquireLease(key, ttlMs),
          (cause) => {
            releaseGuard();
            return Effect.failCause(cause);
          },
        );
        if (lease === null) {
          releaseGuard();
          return null;
        }
        guards.set(lease, { key, release: releaseGuard });
        return lease;
      }),

    renewLease: leases.renewLease,

    releaseLease: (key, lease) =>
      Effect.ensuring(
        leases.releaseLease(key, lease),
        Effect.sync(() => {
          const entry = guards.get(lease);
          if (entry?.key !== key) return;
          guards.delete(lease);
          entry.release();
        }),
      ),
  };
};

/**
 * Linkshu's `KeyValueStore` over device-local storage that is never synced.
 * Values and leases live under their own prefixes, so `listKeys` sees only
 * this store's values; every platform stores the same keys, so the wallet
 * state means the same everywhere.
 */
export const makeStorageKeyValueStore = ({
  storage,
  leases = storageLeases(storage),
  acquireGuard,
}: {
  readonly storage: SyncStorage;
  readonly leases?: Leases;
  readonly acquireGuard: AcquireWalletWorkGuard;
}): KeyValueStoreService => ({
  get: (key) => Effect.sync(() => storage.getItem(VALUE_KEY_PREFIX + key)),

  set: (key, value) =>
    Effect.sync(() => storage.setItem(VALUE_KEY_PREFIX + key, value)),

  remove: (key) =>
    Effect.sync(() => storage.removeItem(VALUE_KEY_PREFIX + key)),

  listKeys: (prefix) =>
    Effect.sync(() =>
      storage
        .keys()
        .filter((storageKey) =>
          storageKey.startsWith(VALUE_KEY_PREFIX + prefix),
        )
        .map((storageKey) => storageKey.slice(VALUE_KEY_PREFIX.length)),
    ),

  ...withWalletWorkGuard(leases, acquireGuard),
});
