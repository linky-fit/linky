import { LeaseId, type KeyValueStoreService } from "@linky-fit/linkshu";
import { Clock, Effect, Result } from "effect";

export interface SyncStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
  readonly removeItem: (key: string) => void;
  readonly keys: () => ReadonlyArray<string>;
}

export type Leases = Pick<
  KeyValueStoreService,
  "tryAcquireLease" | "renewLease" | "releaseLease"
>;

export type AcquireWalletWorkGuard = () => Promise<() => void>;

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
        const k = LEASE_KEY_PREFIX + key;
        const held = read(k);
        if (held !== null && held.expiresAtMs > now) return null;
        const lease = LeaseId.make(crypto.randomUUID());
        write(k, { expiresAtMs: now + ttlMs, lease });
        return read(k)?.lease === lease ? lease : null;
      }),
    renewLease: (key, lease, ttlMs) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const k = LEASE_KEY_PREFIX + key;
        if (read(k)?.lease === lease)
          write(k, { expiresAtMs: now + ttlMs, lease });
      }),
    releaseLease: (key, lease) =>
      Effect.sync(() => {
        const k = LEASE_KEY_PREFIX + key;
        if (read(k)?.lease === lease) storage.removeItem(k);
      }),
  };
};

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
        .filter((k) => k.startsWith(VALUE_KEY_PREFIX + prefix))
        .map((k) => k.slice(VALUE_KEY_PREFIX.length)),
    ),
  ...withWalletWorkGuard(leases, acquireGuard),
});
