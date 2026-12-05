import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { Option, Schema } from "effect";
import {
  getDefaultAllowedDisplayCurrencies,
  getDefaultDisplayCurrency,
} from "./browserPreferences";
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
} from "./constants";
import {
  normalizeAllowedDisplayCurrencies,
  parseDisplayCurrency,
  type DisplayCurrency,
} from "./displayAmounts";
import {
  DEFAULT_RECEIVE_METHOD,
  parseReceiveMethod,
  type ReceiveMethod,
} from "./receiveMethod";
import { nowSeconds } from "./time";
import { trimString } from "./validation";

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

const readStoredInt = (key: string, kv: KeyValueStorage): number | null => {
  const parsed = Number.parseInt(trimString(kv.getItem(key)), 10);
  return Number.isFinite(parsed) ? parsed : null;
};

const getLegacyDefaultDisplayCurrency = (
  kv: KeyValueStorage,
  language: string,
): DisplayCurrency =>
  kv.getItem(UNIT_TOGGLE_STORAGE_KEY) === "1"
    ? "btc"
    : getDefaultDisplayCurrency(language);

/** `language`: the device's first preferred language tag, lowercased. */
export const getInitialDisplayCurrency = (
  kv: KeyValueStorage,
  language: string,
): DisplayCurrency => {
  const allowedCurrencies = getInitialAllowedDisplayCurrencies(kv, language);
  const stored = parseDisplayCurrency(kv.getItem(DISPLAY_CURRENCY_STORAGE_KEY));
  if (stored && allowedCurrencies.includes(stored)) return stored;

  const legacyDefault = getLegacyDefaultDisplayCurrency(kv, language);
  if (allowedCurrencies.includes(legacyDefault)) return legacyDefault;

  return allowedCurrencies[0] ?? legacyDefault;
};

export const getInitialAllowedDisplayCurrencies = (
  kv: KeyValueStorage,
  language: string,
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
      getDefaultDisplayCurrency(language),
    );
  }

  const legacyDefault =
    parseDisplayCurrency(kv.getItem(DISPLAY_CURRENCY_STORAGE_KEY)) ??
    getLegacyDefaultDisplayCurrency(kv, language);

  return normalizeAllowedDisplayCurrencies(
    getDefaultAllowedDisplayCurrencies(language).concat(legacyDefault),
    legacyDefault,
  );
};

// Default on: only an explicit "0" disables decimal places.
export const getInitialDecimalAmountInputEnabled = (
  kv: KeyValueStorage,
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
  kv: KeyValueStorage,
): number | null => {
  const raw = trimString(kv.getItem(SEEN_RECEIPTS_ENABLED_AT_SEC_STORAGE_KEY));
  if (raw === "0") return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : nowSeconds();
};

export const getInitialPayWithCashuEnabled = (kv: KeyValueStorage): boolean => {
  const stored = trimString(kv.getItem(PAY_WITH_CASHU_STORAGE_KEY));
  return !stored || stored === "1";
};

export const getInitialReceiveMethod = (kv: KeyValueStorage): ReceiveMethod =>
  parseReceiveMethod(kv.getItem(RECEIVE_METHOD_STORAGE_KEY)) ??
  DEFAULT_RECEIVE_METHOD;

export const getInitialShowProfileQrOnTiltEnabled = (
  kv: KeyValueStorage,
): boolean => kv.getItem(SHOW_PROFILE_QR_ON_TILT_STORAGE_KEY) !== "0";

export const getInitialLightningInvoiceAutoPayLimit = (
  kv: KeyValueStorage,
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
  kv: KeyValueStorage,
): number => {
  const stored = readStoredInt(
    BANK_PAYMENT_OFFER_RECIPIENT_COUNT_STORAGE_KEY,
    kv,
  );
  return stored !== null && stored > 0 ? stored : fallback;
};

export const getInitialBankPaymentOfferStaggerDelaySec = (
  fallback: number,
  kv: KeyValueStorage,
): number => {
  const stored = readStoredInt(
    BANK_PAYMENT_OFFER_STAGGER_DELAY_SEC_STORAGE_KEY,
    kv,
  );
  return stored !== null && stored >= 0 ? stored : fallback;
};

export const getInitialNostrIdentitySource = (
  kv: KeyValueStorage,
): "custom" | "derived" =>
  trimString(kv.getItem(NOSTR_IDENTITY_SOURCE_STORAGE_KEY)) === "custom"
    ? "custom"
    : "derived";

export const getInitialNostrIdentitySwitchedAtSec = (
  kv: KeyValueStorage,
): number | null => {
  const stored = readStoredInt(NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY, kv);
  return stored !== null && stored > 0 ? stored : null;
};
