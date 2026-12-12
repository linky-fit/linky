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

export const readKvJson = <A, I>(
  kv: KeyValueStorage,
  key: string,
  schema: Schema.Codec<A, I>,
  fallback: A,
): A => {
  const raw = kv.getItem(key);
  if (!raw) return fallback;
  try {
    return Option.getOrElse(
      Schema.decodeUnknownOption(schema)(JSON.parse(raw)),
      () => fallback,
    );
  } catch {
    return fallback;
  }
};

export const writeKvJson = (
  kv: KeyValueStorage,
  key: string,
  value: unknown,
): void => {
  try {
    kv.setItem(key, JSON.stringify(value));
  } catch {
    // Non-serializable values are not persisted.
  }
};

const readStoredInt = (
  kv: KeyValueStorage,
  key: string,
  min: number,
  fallback: number,
): number => {
  const parsed = Number.parseInt(trimString(kv.getItem(key)), 10);
  return Number.isFinite(parsed) && parsed >= min ? parsed : fallback;
};

const readFlagDefaultOn = (kv: KeyValueStorage, key: string): boolean => {
  const stored = trimString(kv.getItem(key));
  return !stored || stored === "1";
};

const legacyDefaultCurrency = (
  kv: KeyValueStorage,
  language: string,
): DisplayCurrency =>
  kv.getItem(UNIT_TOGGLE_STORAGE_KEY) === "1"
    ? "btc"
    : getDefaultDisplayCurrency(language);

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
    legacyDefaultCurrency(kv, language);
  return normalizeAllowedDisplayCurrencies(
    getDefaultAllowedDisplayCurrencies(language).concat(legacyDefault),
    legacyDefault,
  );
};

export const getInitialDisplayCurrency = (
  kv: KeyValueStorage,
  language: string,
): DisplayCurrency => {
  const allowed = getInitialAllowedDisplayCurrencies(kv, language);
  const stored = parseDisplayCurrency(kv.getItem(DISPLAY_CURRENCY_STORAGE_KEY));
  if (stored && allowed.includes(stored)) return stored;
  const legacy = legacyDefaultCurrency(kv, language);
  return allowed.includes(legacy) ? legacy : (allowed[0] ?? legacy);
};

export const getInitialDecimalAmountInputEnabled = (
  kv: KeyValueStorage,
): boolean => readFlagDefaultOn(kv, DECIMAL_AMOUNT_INPUT_STORAGE_KEY);

export const getInitialSeenReceiptsEnabledAtSec = (
  kv: KeyValueStorage,
): number | null => {
  const raw = trimString(kv.getItem(SEEN_RECEIPTS_ENABLED_AT_SEC_STORAGE_KEY));
  if (raw === "0") return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : nowSeconds();
};

export const getInitialPayWithCashuEnabled = (kv: KeyValueStorage): boolean =>
  readFlagDefaultOn(kv, PAY_WITH_CASHU_STORAGE_KEY);

export const getInitialReceiveMethod = (kv: KeyValueStorage): ReceiveMethod =>
  parseReceiveMethod(kv.getItem(RECEIVE_METHOD_STORAGE_KEY)) ??
  DEFAULT_RECEIVE_METHOD;

export const getInitialShowProfileQrOnTiltEnabled = (
  kv: KeyValueStorage,
): boolean => kv.getItem(SHOW_PROFILE_QR_ON_TILT_STORAGE_KEY) !== "0";

export const getInitialLightningInvoiceAutoPayLimit = (
  kv: KeyValueStorage,
): number =>
  readStoredInt(
    kv,
    LIGHTNING_INVOICE_AUTO_PAY_LIMIT_STORAGE_KEY,
    0,
    LIGHTNING_INVOICE_AUTO_PAY_LIMIT_SAT,
  );

export const getInitialBankPaymentOfferRecipientCount = (
  fallback: number,
  kv: KeyValueStorage,
): number =>
  readStoredInt(
    kv,
    BANK_PAYMENT_OFFER_RECIPIENT_COUNT_STORAGE_KEY,
    1,
    fallback,
  );

export const getInitialBankPaymentOfferStaggerDelaySec = (
  fallback: number,
  kv: KeyValueStorage,
): number =>
  readStoredInt(
    kv,
    BANK_PAYMENT_OFFER_STAGGER_DELAY_SEC_STORAGE_KEY,
    0,
    fallback,
  );

export const getInitialNostrIdentitySource = (
  kv: KeyValueStorage,
): "custom" | "derived" =>
  trimString(kv.getItem(NOSTR_IDENTITY_SOURCE_STORAGE_KEY)) === "custom"
    ? "custom"
    : "derived";

export const getInitialNostrIdentitySwitchedAtSec = (
  kv: KeyValueStorage,
): number | null => {
  const stored = readStoredInt(
    kv,
    NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY,
    1,
    0,
  );
  return stored > 0 ? stored : null;
};
