import { OwnerId } from "@linky-fit/linksync";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { Option, Schema } from "effect";
import {
  getDefaultAllowedDisplayCurrencies,
  getDefaultDisplayCurrency,
} from "@linky-fit/linky-core/utils/browserPreferences";
import { getPrimaryBrowserLanguage } from "../platform/browserLanguage";
import {
  BANK_PAYMENT_OFFER_RECIPIENT_COUNT_STORAGE_KEY,
  BANK_PAYMENT_OFFER_STAGGER_DELAY_SEC_STORAGE_KEY,
  DECIMAL_AMOUNT_INPUT_STORAGE_KEY,
  DISPLAY_ALLOWED_CURRENCIES_STORAGE_KEY,
  DISPLAY_CURRENCY_STORAGE_KEY,
  LIGHTNING_INVOICE_AUTO_PAY_LIMIT_SAT,
  LIGHTNING_INVOICE_AUTO_PAY_LIMIT_STORAGE_KEY,
  NOSTR_IDENTITY_SOURCE_STORAGE_KEY,
  NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY,
  PAY_WITH_CASHU_STORAGE_KEY,
  RECEIVE_METHOD_STORAGE_KEY,
  SEEN_RECEIPTS_ENABLED_AT_SEC_STORAGE_KEY,
  SHOW_PROFILE_QR_ON_TILT_STORAGE_KEY,
  UNIT_TOGGLE_STORAGE_KEY,
} from "@linky-fit/linky-core/utils/constants";
import {
  normalizeAllowedDisplayCurrencies,
  parseDisplayCurrency,
  type DisplayCurrency,
} from "@linky-fit/linky-core/utils/displayAmounts";
import {
  DEFAULT_RECEIVE_METHOD,
  parseReceiveMethod,
  type ReceiveMethod,
} from "@linky-fit/linky-core/utils/receiveMethod";
import { trimString } from "@linky-fit/linky-core/utils/validation";

import { nowSeconds, sleep } from "@linky-fit/linky-core/utils/time";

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

/** The JSON value at `key` decoded by `schema`, or `fallback`. */
export const readKvJson = <A, I>(
  kv: KeyValueStorage,
  key: string,
  schema: Schema.Codec<A, I>,
  fallback: A,
): A => {
  const raw = kv.getItem(key);
  if (!raw) return fallback;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fallback;
  }
  return Option.getOrElse(
    Schema.decodeUnknownOption(schema)(parsed),
    () => fallback,
  );
};

export const writeKvJson = (
  kv: KeyValueStorage,
  key: string,
  value: unknown,
): void => {
  try {
    kv.setItem(key, JSON.stringify(value));
  } catch {
    // Circular or non-serializable values are not persisted.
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

const readStoredInt = (
  key: string,
  kv: KeyValueStorage = localStorageKv,
): number | null => {
  const parsed = Number.parseInt(trimString(kv.getItem(key)), 10);
  return Number.isFinite(parsed) ? parsed : null;
};

const getLegacyDefaultDisplayCurrency = (
  kv: KeyValueStorage,
): DisplayCurrency =>
  kv.getItem(UNIT_TOGGLE_STORAGE_KEY) === "1"
    ? "btc"
    : getDefaultDisplayCurrency(getPrimaryBrowserLanguage());

export const getInitialDisplayCurrency = (
  kv: KeyValueStorage = localStorageKv,
): DisplayCurrency => {
  const allowedCurrencies = getInitialAllowedDisplayCurrencies(kv);
  const stored = parseDisplayCurrency(kv.getItem(DISPLAY_CURRENCY_STORAGE_KEY));
  if (stored && allowedCurrencies.includes(stored)) return stored;

  const legacyDefault = getLegacyDefaultDisplayCurrency(kv);
  if (allowedCurrencies.includes(legacyDefault)) return legacyDefault;

  return allowedCurrencies[0] ?? legacyDefault;
};

export const getInitialAllowedDisplayCurrencies = (
  kv: KeyValueStorage = localStorageKv,
): DisplayCurrency[] => {
  const stored = readKvJson(
    kv,
    DISPLAY_ALLOWED_CURRENCIES_STORAGE_KEY,
    Schema.NullOr(Schema.Array(Schema.String)),
    null,
  );
  if (stored) {
    return normalizeAllowedDisplayCurrencies(
      stored,
      getDefaultDisplayCurrency(getPrimaryBrowserLanguage()),
    );
  }

  const legacyDefault =
    parseDisplayCurrency(kv.getItem(DISPLAY_CURRENCY_STORAGE_KEY)) ??
    getLegacyDefaultDisplayCurrency(kv);

  return normalizeAllowedDisplayCurrencies(
    getDefaultAllowedDisplayCurrencies(getPrimaryBrowserLanguage()).concat(
      legacyDefault,
    ),
    legacyDefault,
  );
};

// Default on: only an explicit "0" disables decimal places.
export const getInitialDecimalAmountInputEnabled = (
  kv: KeyValueStorage = localStorageKv,
): boolean => {
  const stored = trimString(kv.getItem(DECIMAL_AMOUNT_INPUT_STORAGE_KEY));
  return !stored || stored === "1";
};

// Default ON: an absent key self-initializes to "enabled now", so both fresh
// installs and updated ones start sending receipts with a baseline of first
// launch — history older than the feature is still never reported. "0" is the
// explicit off state.
// Only an explicit "0" disables seen receipts; removing the key re-enables them.
export const getInitialSeenReceiptsEnabledAtSec = (
  kv: KeyValueStorage = localStorageKv,
): number | null => {
  const raw = trimString(kv.getItem(SEEN_RECEIPTS_ENABLED_AT_SEC_STORAGE_KEY));
  if (raw === "0") return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : nowSeconds();
};

export const getInitialPayWithCashuEnabled = (
  kv: KeyValueStorage = localStorageKv,
): boolean => {
  const stored = trimString(kv.getItem(PAY_WITH_CASHU_STORAGE_KEY));
  return !stored || stored === "1";
};

export const getInitialReceiveMethod = (
  kv: KeyValueStorage = localStorageKv,
): ReceiveMethod =>
  parseReceiveMethod(kv.getItem(RECEIVE_METHOD_STORAGE_KEY)) ??
  DEFAULT_RECEIVE_METHOD;

export const getInitialShowProfileQrOnTiltEnabled = (
  kv: KeyValueStorage = localStorageKv,
): boolean => kv.getItem(SHOW_PROFILE_QR_ON_TILT_STORAGE_KEY) !== "0";

export const getInitialLightningInvoiceAutoPayLimit = (
  kv: KeyValueStorage = localStorageKv,
): number => {
  const stored = readStoredInt(
    LIGHTNING_INVOICE_AUTO_PAY_LIMIT_STORAGE_KEY,
    kv,
  );
  return stored !== null && stored >= 0
    ? stored
    : LIGHTNING_INVOICE_AUTO_PAY_LIMIT_SAT;
};

export const getInitialBankPaymentOfferRecipientCount = (
  fallback: number,
  kv: KeyValueStorage = localStorageKv,
): number => {
  const stored = readStoredInt(
    BANK_PAYMENT_OFFER_RECIPIENT_COUNT_STORAGE_KEY,
    kv,
  );
  return stored !== null && stored > 0 ? stored : fallback;
};

export const getInitialBankPaymentOfferStaggerDelaySec = (
  fallback: number,
  kv: KeyValueStorage = localStorageKv,
): number => {
  const stored = readStoredInt(
    BANK_PAYMENT_OFFER_STAGGER_DELAY_SEC_STORAGE_KEY,
    kv,
  );
  return stored !== null && stored >= 0 ? stored : fallback;
};

export const getInitialNostrIdentitySource = (): "custom" | "derived" =>
  trimString(safeLocalStorageGet(NOSTR_IDENTITY_SOURCE_STORAGE_KEY)) ===
  "custom"
    ? "custom"
    : "derived";

export const getInitialNostrIdentitySwitchedAtSec = (): number | null => {
  const stored = readStoredInt(NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY);
  return stored !== null && stored > 0 ? stored : null;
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

/** `localStorage` as linksync's device-local key-value port. */
export const localStorageKv: KeyValueStorage = {
  getItem: safeLocalStorageGet,
  setItem: safeLocalStorageSet,
  removeItem: safeLocalStorageRemove,
};
