import type { FiatRates } from "@linky-fit/linkshu";
export type { FiatRates } from "@linky-fit/linkshu";
import { formatInteger, normalizeLocale } from "./formatting";

export type FiatDisplayCurrency = "czk" | "eur" | "chf" | "usd" | "brl";
export type DisplayCurrency = "sat" | "btc" | FiatDisplayCurrency | "hidden";

export const DISPLAY_CURRENCIES: ReadonlyArray<DisplayCurrency> = [
  "sat",
  "btc",
  "czk",
  "eur",
  "chf",
  "usd",
  "brl",
  "hidden",
];

export interface DisplayAmountOptions {
  displayCurrency: DisplayCurrency;
  fiatRates: FiatRates | null;
  lang?: string;
}

export interface DisplayAmountParts {
  amountText: string;
  approxPrefix: string;
  unitLabel: string;
}

const SATS_PER_BTC = 100_000_000;
const BTC_FRACTION_DIGITS = 8;

const FIAT_RATE_KEYS: Readonly<Record<FiatDisplayCurrency, keyof FiatRates>> = {
  czk: "czkPerBtc",
  eur: "eurPerBtc",
  chf: "chfPerBtc",
  usd: "usdPerBtc",
  brl: "brlPerBtc",
};

const CURRENCY_ALIASES: Readonly<Record<string, DisplayCurrency>> = {
  b: "btc",
  masked: "hidden",
};

export const isFiatDisplayCurrency = (
  c: DisplayCurrency,
): c is FiatDisplayCurrency => c in FIAT_RATE_KEYS;

const isDisplayCurrency = (value: unknown): value is DisplayCurrency =>
  DISPLAY_CURRENCIES.some((c) => c === value);

export const getDisplayFractionDigits = (c: DisplayCurrency): number =>
  c === "btc" ? BTC_FRACTION_DIGITS : isFiatDisplayCurrency(c) ? 2 : 0;

export const parseDisplayCurrency = (
  value: string | null | undefined,
): DisplayCurrency | null => {
  const normalized = (value ?? "").trim().toLowerCase();
  if (isDisplayCurrency(normalized)) return normalized;
  return CURRENCY_ALIASES[normalized] ?? null;
};

export const normalizeAllowedDisplayCurrencies = (
  values: readonly string[] | null | undefined,
  fallbackCurrency: DisplayCurrency,
): DisplayCurrency[] => {
  const out = Array.from(new Set((values ?? []).filter(isDisplayCurrency)));
  return out.length > 0 ? out : [fallbackCurrency];
};

export const getNextDisplayCurrency = (
  currentCurrency: DisplayCurrency,
  allowedCurrencies: readonly DisplayCurrency[],
): DisplayCurrency => {
  const allowed = new Set(
    normalizeAllowedDisplayCurrencies(allowedCurrencies, currentCurrency),
  );
  const start = DISPLAY_CURRENCIES.indexOf(currentCurrency);
  for (let offset = 1; offset <= DISPLAY_CURRENCIES.length; offset += 1) {
    const next =
      DISPLAY_CURRENCIES[(start + offset) % DISPLAY_CURRENCIES.length];
    if (next && allowed.has(next)) return next;
  }
  return currentCurrency;
};

export const getDisplayUnitLabel = (
  displayCurrency: DisplayCurrency,
  lang?: string,
): string => {
  if (displayCurrency === "btc") return "₿";
  if (displayCurrency === "hidden") return "*****";
  if (displayCurrency === "sat") return "sat";
  if (displayCurrency === "czk") {
    return normalizeLocale(lang).startsWith("cs") ? "Kč" : "CZK";
  }
  if (displayCurrency === "brl") {
    return normalizeLocale(lang).startsWith("pt") ? "R$" : "BRL";
  }
  return displayCurrency.toUpperCase();
};

const formatters = new Map<string, Intl.NumberFormat>();
const getNumberFormatter = (
  locale: string,
  maxFractionDigits: number,
): Intl.NumberFormat => {
  const key = `${locale}:${maxFractionDigits}`;
  let fmt = formatters.get(key);
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale, {
      maximumFractionDigits: maxFractionDigits,
      minimumFractionDigits: 0,
    });
    formatters.set(key, fmt);
  }
  return fmt;
};

const normalizeAmountSat = (amountSat: number): number =>
  Number.isFinite(amountSat) ? Math.max(0, Math.trunc(amountSat)) : 0;

const satToBtcInputValue = (amountSat: number): string => {
  const digits = String(normalizeAmountSat(amountSat)).padStart(
    BTC_FRACTION_DIGITS + 1,
    "0",
  );
  const whole = digits.slice(0, -BTC_FRACTION_DIGITS);
  const fraction = digits.slice(-BTC_FRACTION_DIGITS).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
};

const btcInputValueToSat = (value: string): number => {
  const match = /^(\d+)(?:\.(\d*))?$/.exec(value.trim().replace(",", "."));
  if (!match) return 0;
  const fraction = (match[2] ?? "")
    .slice(0, BTC_FRACTION_DIGITS)
    .padEnd(BTC_FRACTION_DIGITS, "0");
  const sat = Number.parseInt(`${match[1]}${fraction}`, 10);
  return Number.isFinite(sat) && sat > 0 ? sat : 0;
};

export const convertSatToFiat = (
  amountSat: number,
  currency: FiatDisplayCurrency,
  fiatRates: FiatRates,
): number =>
  (normalizeAmountSat(amountSat) / SATS_PER_BTC) *
  fiatRates[FIAT_RATE_KEYS[currency]];

export const convertFiatToSat = (
  fiatValue: number,
  currency: FiatDisplayCurrency,
  fiatRates: FiatRates,
): number => {
  if (!Number.isFinite(fiatValue) || fiatValue <= 0) return 0;
  const sat = Math.round(
    (fiatValue / fiatRates[FIAT_RATE_KEYS[currency]]) * SATS_PER_BTC,
  );
  return Number.isFinite(sat) && sat > 0 ? sat : 0;
};

const parsePositiveInteger = (value: string): number => {
  const parsed = Number.parseInt(value.replace(/\D/g, ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

const parsePositiveDisplayNumber = (value: string): number => {
  const normalized = value.trim().replace(",", ".");
  if (!/^\d+(?:\.\d*)?$/.test(normalized)) return 0;
  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

const getDisplayAmountInputValue = (
  amountSat: number,
  options: DisplayAmountOptions,
): string => {
  const normalized = normalizeAmountSat(amountSat);
  if (normalized <= 0) return "";
  if (options.displayCurrency === "btc") return satToBtcInputValue(normalized);
  if (isFiatDisplayCurrency(options.displayCurrency) && options.fiatRates) {
    return String(
      Math.max(
        0,
        Math.round(
          convertSatToFiat(
            normalized,
            options.displayCurrency,
            options.fiatRates,
          ),
        ),
      ),
    );
  }
  return String(normalized);
};

const toAmountSatFromDisplayInput = (
  displayValue: string,
  options: DisplayAmountOptions,
): number => {
  if (options.displayCurrency === "btc")
    return btcInputValueToSat(displayValue);
  const parsed = parsePositiveDisplayNumber(displayValue);
  if (parsed <= 0) return 0;
  return isFiatDisplayCurrency(options.displayCurrency) && options.fiatRates
    ? convertFiatToSat(parsed, options.displayCurrency, options.fiatRates)
    : parsed;
};

export const applyAmountInputKeyWithDraft = (
  currentAmount: string,
  currentDisplayValue: string | null,
  key: string,
  options: DisplayAmountOptions,
  allowDecimals: boolean,
): { amountSat: string; displayValue: string } => {
  const displayValue =
    currentDisplayValue ??
    getDisplayAmountInputValue(parsePositiveInteger(currentAmount), options);
  const fractionDigits = allowDecimals
    ? getDisplayFractionDigits(options.displayCurrency)
    : 0;

  let next = displayValue;
  if (key === "C") next = "";
  else if (key === "⌫") next = displayValue.slice(0, -1);
  else if (key === "." || key === ",") {
    if (fractionDigits > 0 && !displayValue.includes(".")) {
      next = `${displayValue || "0"}.`;
    }
  } else if (/^\d$/.test(key)) {
    const candidate = (displayValue + key).replace(/^0+(\d)/, "$1");
    if (
      fractionDigits === 0 ||
      new RegExp(`^\\d*(?:\\.\\d{0,${fractionDigits}})?$`).test(candidate)
    ) {
      next = candidate;
    }
  }

  const nextSat = toAmountSatFromDisplayInput(next, options);
  return { amountSat: nextSat > 0 ? String(nextSat) : "", displayValue: next };
};

export const applyAmountInputKey = (
  currentAmount: string,
  key: string,
  options: DisplayAmountOptions,
): string =>
  applyAmountInputKeyWithDraft(currentAmount, null, key, options, false)
    .amountSat;

export const formatDisplayAmountParts = (
  amountSat: number,
  options: DisplayAmountOptions,
): DisplayAmountParts => {
  const normalized = normalizeAmountSat(amountSat);
  const locale = normalizeLocale(options.lang);
  if (options.displayCurrency === "hidden") {
    return { amountText: "*****", approxPrefix: "", unitLabel: "" };
  }
  if (options.displayCurrency === "btc") {
    return {
      amountText: getNumberFormatter(locale, BTC_FRACTION_DIGITS).format(
        normalized / SATS_PER_BTC,
      ),
      approxPrefix: "",
      unitLabel: getDisplayUnitLabel("btc", options.lang),
    };
  }
  if (isFiatDisplayCurrency(options.displayCurrency) && options.fiatRates) {
    const currency = options.displayCurrency;
    return {
      amountText: getNumberFormatter(locale, 0).format(
        convertSatToFiat(normalized, currency, options.fiatRates),
      ),
      approxPrefix: normalized > 0 ? "~" : "",
      unitLabel: getDisplayUnitLabel(currency, options.lang),
    };
  }
  return {
    amountText: formatInteger(normalized, options.lang),
    approxPrefix: "",
    unitLabel: getDisplayUnitLabel("sat", options.lang),
  };
};

export const formatDisplayAmountText = (
  amountSat: number,
  options: DisplayAmountOptions,
): string => {
  const parts = formatDisplayAmountParts(amountSat, options);
  return [`${parts.approxPrefix}${parts.amountText}`, parts.unitLabel.trim()]
    .filter(Boolean)
    .join(" ");
};
