import {
  formatDomesticBankAccount,
  getBankPaymentEditableFieldKeys,
  updateBankPaymentFields,
  BANK_PAYMENT_OFFER_MAX_STAGGER_DELAY_SEC,
  BANK_PAYMENT_OFFER_MIN_STAGGER_DELAY_SEC,
  type BankPayment,
  type BankPaymentFieldKey,
  type BankPaymentFormat,
  type BankPaymentOfferOutcome,
} from "@linky-fit/proxy-payment";
import type { I18nKey, Translate } from "../i18n/index";
import type { ContactRowLike } from "../types/appTypes";
import type { DisplayCurrency, FiatRates } from "../utils/displayAmounts";
import { formatInteger } from "../utils/formatting";
import type { Lang } from "../i18n/index";

interface SpdPaymentFieldRow {
  key: string;
  label: string;
  value: string;
}

export const getSpdField = (payment: BankPayment, key: string): string =>
  (payment.fields[key] ?? "").trim();

// Czech and Slovak accounts are shown the way their banks display them.
const getDisplayedFieldValue = (payment: BankPayment, key: string): string => {
  const value = getSpdField(payment, key);
  return key === "ACC" ? (formatDomesticBankAccount(value) ?? value) : value;
};

const SATS_PER_BTC = 100_000_000;

// Bank QR formats carry the due date as YYYYMMDD; the date input speaks ISO.
export const toDateInputValue = (value: string): string =>
  /^\d{8}$/.test(value)
    ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`
    : "";

export const fromDateInputValue = (value: string): string =>
  value.replace(/-/g, "");

export const getOfferContactKey = (contact: ContactRowLike): string => {
  const id = (contact.id ?? "").trim();
  if (id) return `id:${id}`;
  return `npub:${(contact.npub ?? "").trim()}`;
};

// Selection keeps insertion order: the offer is extended to recipients in
// this order when a stagger delay is set.
export const getInitialOfferContactKeys = (
  contacts: readonly ContactRowLike[],
  count: number,
): string[] =>
  contacts.slice(0, Math.max(0, count)).map(getOfferContactKey).filter(Boolean);

export const clampOfferDelaySec = (value: number): number => {
  if (!Number.isFinite(value)) return BANK_PAYMENT_OFFER_MIN_STAGGER_DELAY_SEC;
  return Math.min(
    BANK_PAYMENT_OFFER_MAX_STAGGER_DELAY_SEC,
    Math.max(BANK_PAYMENT_OFFER_MIN_STAGGER_DELAY_SEC, Math.trunc(value)),
  );
};

export const OUTCOME_DOTS: Record<
  BankPaymentOfferOutcome,
  { label: I18nKey; tone: "accent" | "danger" | "neutral" }
> = {
  canceled: { label: "spdPaymentOutcomeCanceled", tone: "danger" },
  settled: { label: "spdPaymentOutcomeSettled", tone: "accent" },
  unaccepted: { label: "spdPaymentOutcomeUnaccepted", tone: "neutral" },
};

const getRateForCurrency = (
  currency: string,
  fiatRates: FiatRates,
): number | null => {
  switch (currency.toUpperCase()) {
    case "BRL":
      return fiatRates.brlPerBtc;
    case "CHF":
      return fiatRates.chfPerBtc;
    case "CZK":
      return fiatRates.czkPerBtc;
    case "EUR":
      return fiatRates.eurPerBtc;
    case "USD":
      return fiatRates.usdPerBtc;
    default:
      return null;
  }
};

export const parseSpdAmount = (value: string): number | null => {
  const normalized = value.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null;

  const amount = Number.parseFloat(normalized);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return amount;
};

export const getSpdAmountSat = (
  payment: BankPayment,
  fiatRates: FiatRates | null,
): number | null => {
  const amount = parseSpdAmount(getSpdField(payment, "AM"));
  if (amount === null) return null;

  const currency = getSpdField(payment, "CC").toUpperCase();
  if (currency === "SAT" || currency === "SATS") {
    return Math.round(amount);
  }

  if (!fiatRates) return null;

  const rate = getRateForCurrency(currency, fiatRates);
  if (rate === null || rate <= 0) return null;

  const amountSat = Math.round((amount / rate) * SATS_PER_BTC);
  return Number.isFinite(amountSat) && amountSat > 0 ? amountSat : null;
};

const FIELD_LABEL_KEYS: Record<BankPaymentFieldKey, I18nKey> = {
  ACC: "spdPaymentAccount",
  AM: "spdPaymentAmount",
  BIC: "spdPaymentBic",
  CITY: "spdPaymentCity",
  DT: "spdPaymentDueDate",
  MSG: "spdPaymentMessage",
  RF: "spdPaymentReference",
  RN: "spdPaymentRecipient",
  "X-KS": "spdPaymentConstantSymbol",
  "X-SS": "spdPaymentSpecificSymbol",
  "X-VS": "spdPaymentVariableSymbol",
};

// A Pix payment is addressed by a key, not an account number.
export const getFieldLabelKey = (
  format: BankPaymentFormat,
  key: BankPaymentFieldKey,
): I18nKey =>
  format === "pix" && key === "ACC"
    ? "spdPaymentPixKey"
    : FIELD_LABEL_KEYS[key];

export const buildSpdRows = (
  payment: BankPayment,
  t: Translate,
): SpdPaymentFieldRow[] =>
  getBankPaymentEditableFieldKeys(payment.format).flatMap((key) => {
    const value = getDisplayedFieldValue(payment, key);
    return value
      ? [{ key, label: t(getFieldLabelKey(payment.format, key)), value }]
      : [];
  });

export type BankPaymentFields = Record<string, string>;

// `confirmed` edits are what the offer is built from; `draft` holds the form
// while the user is editing and becomes `confirmed` on confirm.
export interface BankPaymentEdits {
  confirmed: BankPaymentFields | null;
  draft: BankPaymentFields | null;
  payload: string;
}

// The currency is only editable for a manual entry; a scanned payment keeps
// its own value through the merge.
export const createDraftFields = (payment: BankPayment): BankPaymentFields =>
  Object.fromEntries(
    ["CC", "AM", ...getBankPaymentEditableFieldKeys(payment.format)].map(
      (key) => [key, getDisplayedFieldValue(payment, key)],
    ),
  );

interface BankPaymentEditError {
  field: string | null;
  key: I18nKey;
}

const EDIT_ERRORS: Record<string, BankPaymentEditError> = {
  "bank-payment-invalid-account": {
    field: "ACC",
    key: "spdPaymentInvalidAccount",
  },
  "bank-payment-invalid-amount": {
    field: "AM",
    key: "spdPaymentInvalidAmount",
  },
  "bank-payment-invalid-bic": { field: "BIC", key: "spdPaymentInvalidBic" },
  "bank-payment-invalid-city": { field: "CITY", key: "spdPaymentInvalidCity" },
  "bank-payment-invalid-message": {
    field: "MSG",
    key: "spdPaymentInvalidMessage",
  },
  "bank-payment-invalid-recipient": {
    field: "RN",
    key: "spdPaymentInvalidRecipient",
  },
  "bank-payment-invalid-reference": {
    field: "RF",
    key: "spdPaymentInvalidReference",
  },
  "spd-missing-account": { field: "ACC", key: "spdPaymentMissingAccount" },
};

const getEditError = (error: unknown): BankPaymentEditError =>
  (error instanceof Error ? EDIT_ERRORS[error.message] : undefined) ?? {
    field: null,
    key: "spdPaymentEditInvalid",
  };

export const applyBankPaymentEdits = (
  payment: BankPayment,
  fields: BankPaymentFields | null,
): { error: BankPaymentEditError | null; payment: BankPayment | null } => {
  if (!fields) return { error: null, payment };
  try {
    return { error: null, payment: updateBankPaymentFields(payment, fields) };
  } catch (error) {
    return { error: getEditError(error), payment: null };
  }
};

/**
 * The transfer's amount in the display unit: approximate in the transfer's
 * own currency when the user displays that one, else its sat value; empty
 * while the sats are unknown.
 */
export const bankPaymentAmountText = (args: {
  amount: number | null;
  amountSat: number | null;
  /** The transfer's currency code, lowercased like the display currencies. */
  currency: string;
  displayCurrency: DisplayCurrency;
  displayUnit: string;
  formatDisplayedAmountText: (amountSat: number) => string;
  lang: Lang;
}): string =>
  args.displayCurrency === "hidden" && args.amount !== null
    ? "*****"
    : args.amount !== null && args.currency === args.displayCurrency
      ? `~${formatInteger(Math.round(args.amount), args.lang)} ${args.displayUnit}`
      : args.amountSat === null
        ? ""
        : args.formatDisplayedAmountText(args.amountSat);
