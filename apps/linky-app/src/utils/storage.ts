import { OwnerId } from "@linky-fit/linksync";
import { Schema } from "effect";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { readKvJson, writeKvJson } from "@linky-fit/linky-core/utils/storage";
import { sleep } from "@linky-fit/linky-core/utils/time";
import { onStorageKeyChangedInAnotherTab } from "../platform/storageEvents";

export const safeLocalStorageGet = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

export const safeLocalStorageSet = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable or full in privacy-restricted browsers.
  }
};

/** False when storage refused the write, full or unavailable. */
export const tryLocalStorageSet = (key: string, value: string): boolean => {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
};

export const safeLocalStorageRemove = (key: string): void => {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage can be unavailable in privacy-restricted browsers.
  }
};

export const safeLocalStorageClear = (): void => {
  try {
    localStorage.clear();
  } catch {
    // Storage can be unavailable in privacy-restricted browsers.
  }
};

export const safeSessionStorageGet = (key: string): string | null => {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
};

export const safeSessionStorageSet = (key: string, value: string): void => {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable or full in privacy-restricted browsers.
  }
};

export const safeSessionStorageRemove = (key: string): void => {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Storage can be unavailable in privacy-restricted browsers.
  }
};

export const safeSessionStorageClear = (): void => {
  try {
    sessionStorage.clear();
  } catch {
    // Storage can be unavailable in privacy-restricted browsers.
  }
};

export const safeLocalStorageKeys = (): string[] => {
  try {
    const keys: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key !== null) keys.push(key);
    }
    return keys;
  } catch {
    return [];
  }
};

export const safeLocalStorageGetJson = <A, I>(
  key: string,
  schema: Schema.Codec<A, I>,
  fallback: A,
): A => readKvJson(localStorageKv, key, schema, fallback);

export const safeLocalStorageSetJson = (key: string, value: unknown): void =>
  writeKvJson(localStorageKv, key, value);

const LeaseLockRecord = Schema.Struct({
  expiresAtMs: Schema.Number,
  owner: Schema.String,
});

const createLeaseLockOwner = (): string => {
  const randomUuid = globalThis.crypto?.randomUUID?.();
  if (typeof randomUuid === "string" && randomUuid.trim()) return randomUuid;
  return `${Date.now()}:${Math.random().toString(36).slice(2)}`;
};

const readLocalStorageLeaseLock = (key: string) =>
  safeLocalStorageGetJson(key, Schema.NullOr(LeaseLockRecord), null);

export const withLocalStorageLeaseLock = async <T>(args: {
  key: string;
  ttlMs?: number;
  timeoutMs?: number;
  waitMs?: number;
  fn: () => Promise<T>;
}): Promise<T> => {
  const ttlMs =
    Number.isFinite(args.ttlMs) && (args.ttlMs ?? 0) > 0
      ? Math.floor(args.ttlMs ?? 0)
      : 15_000;
  const timeoutMs =
    Number.isFinite(args.timeoutMs) && (args.timeoutMs ?? 0) >= 0
      ? Math.floor(args.timeoutMs ?? 0)
      : 15_000;
  const waitMs =
    Number.isFinite(args.waitMs) && (args.waitMs ?? 0) > 0
      ? Math.floor(args.waitMs ?? 0)
      : 50;

  const owner = createLeaseLockOwner();
  const startedAt = Date.now();

  while (true) {
    const now = Date.now();
    const current = readLocalStorageLeaseLock(args.key);

    if (!current || current.expiresAtMs <= now || current.owner === owner) {
      safeLocalStorageSetJson(args.key, {
        owner,
        expiresAtMs: now + ttlMs,
      });

      const confirmed = readLocalStorageLeaseLock(args.key);
      if (confirmed?.owner === owner) break;
    }

    if (now - startedAt >= timeoutMs) {
      throw new Error(`Timed out waiting for lock: ${args.key}`);
    }

    await sleep(waitMs);
  }

  const heartbeat = globalThis.setInterval(
    () => {
      const current = readLocalStorageLeaseLock(args.key);
      if (current?.owner !== owner) return;
      safeLocalStorageSetJson(args.key, {
        owner,
        expiresAtMs: Date.now() + ttlMs,
      });
    },
    Math.max(250, Math.floor(ttlMs / 3)),
  );

  try {
    return await args.fn();
  } finally {
    globalThis.clearInterval(heartbeat);
    const current = readLocalStorageLeaseLock(args.key);
    if (current?.owner === owner) {
      safeLocalStorageRemove(args.key);
    }
  }
};

// The boot compatibility shim has no query method and cannot lock across tabs.
export const canLockAcrossTabs = (): boolean =>
  typeof navigator.locks?.query === "function";

/** Runs `fn` once no other tab holds `key`; without Web Locks it runs at once. */
export const withTabLock = async <T>(
  key: string,
  fn: () => Promise<T>,
): Promise<T> =>
  canLockAcrossTabs() ? navigator.locks.request(key, fn) : fn();

/**
 * Runs `fn` unless a run under `key` is already going on in any tab, and
 * returns its result; `undefined` when it did not run. Without Web Locks it
 * takes the localStorage lease lock instead, which two tabs can both take,
 * and rejects when that lock is held.
 */
export const withTabLockIfFree = async <T>(args: {
  key: string;
  ttlMs: number;
  fn: () => Promise<T>;
}): Promise<T | undefined> => {
  if (!canLockAcrossTabs()) {
    return withLocalStorageLeaseLock({ ...args, timeoutMs: 0 });
  }
  return navigator.locks.request(args.key, { ifAvailable: true }, (lock) =>
    lock === null ? undefined : args.fn(),
  );
};

/** Set before reloading tabs to delete one account's local Evolu database before mounting `<App />`. */
export const EVOLU_WIPE_PENDING_STORAGE_KEY = "linky.evolu.wipePending.v1";

const OwnerIdSchema = Schema.declare((value): value is OwnerId =>
  OwnerId.is(value),
);

const PendingEvoluWipeSchema = Schema.Struct({
  ownerId: OwnerIdSchema,
  token: Schema.String,
});

export type PendingEvoluWipe = Schema.Schema.Type<
  typeof PendingEvoluWipeSchema
>;

/** Persists a pending local wipe bound to `ownerId`; returns false if storage refused the write. */
export const writePendingEvoluWipe = (ownerId: OwnerId): boolean => {
  const token =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return tryLocalStorageSet(
    EVOLU_WIPE_PENDING_STORAGE_KEY,
    JSON.stringify({ ownerId, token }),
  );
};

export const readPendingEvoluWipe = (): PendingEvoluWipe | null =>
  safeLocalStorageGetJson(
    EVOLU_WIPE_PENDING_STORAGE_KEY,
    Schema.NullOr(PendingEvoluWipeSchema),
    null,
  );

/** `localStorage` as the device-local key-value port. */
export const localStorageKv: KeyValuePort = {
  getItem: safeLocalStorageGet,
  setItem: safeLocalStorageSet,
  removeItem: safeLocalStorageRemove,
  keys: safeLocalStorageKeys,
  trySetItem: tryLocalStorageSet,
  onChangedElsewhere: onStorageKeyChangedInAnotherTab,
};
