import * as PP from "@linky-fit/proxy-payment";
import type { I18nKey, Lang, Translate } from "../i18n/index";
import type { ContactRowLike } from "../types/appTypes";
import type { DisplayCurrency, FiatRates } from "../utils/displayAmounts";
import { formatInteger } from "../utils/formatting";
export type BankPaymentFields = Record<string, string>;
export interface BankPaymentEdits {
  confirmed: BankPaymentFields | null;
  draft: BankPaymentFields | null;
  payload: string;
}
export const getSpdField = (p: PP.BankPayment, k: string): string =>
  (p.fields[k] ?? "").trim();
const disp = (p: PP.BankPayment, k: string) => {
  const v = getSpdField(p, k);
  return k === "ACC" ? (PP.formatDomesticBankAccount(v) ?? v) : v;
};
export const toDateInputValue = (v: string): string =>
  /^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : "";
export const fromDateInputValue = (v: string): string => v.replace(/-/g, "");
export const getOfferContactKey = (c: ContactRowLike): string =>
  (c.id ?? "").trim()
    ? `id:${(c.id ?? "").trim()}`
    : `npub:${(c.npub ?? "").trim()}`;
export const getInitialOfferContactKeys = (
  cs: readonly ContactRowLike[],
  n: number,
): string[] =>
  cs.slice(0, Math.max(0, n)).map(getOfferContactKey).filter(Boolean);
export const clampOfferDelaySec = (v: number): number =>
  Number.isFinite(v)
    ? Math.min(
        PP.BANK_PAYMENT_OFFER_MAX_STAGGER_DELAY_SEC,
        Math.max(PP.BANK_PAYMENT_OFFER_MIN_STAGGER_DELAY_SEC, Math.trunc(v)),
      )
    : PP.BANK_PAYMENT_OFFER_MIN_STAGGER_DELAY_SEC;
export const OUTCOME_DOTS: Record<
  PP.BankPaymentOfferOutcome,
  { label: I18nKey; tone: "accent" | "danger" | "neutral" }
> = {
  canceled: { label: "spdPaymentOutcomeCanceled", tone: "danger" },
  settled: { label: "spdPaymentOutcomeSettled", tone: "accent" },
  unaccepted: { label: "spdPaymentOutcomeUnaccepted", tone: "neutral" },
};
const RATES: Record<string, keyof FiatRates> = {
  BRL: "brlPerBtc",
  CHF: "chfPerBtc",
  CZK: "czkPerBtc",
  EUR: "eurPerBtc",
  USD: "usdPerBtc",
};
export const parseSpdAmount = (v: string): number | null => {
  const n = v.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(n)) return null;
  const a = Number.parseFloat(n);
  return Number.isFinite(a) && a > 0 ? a : null;
};
export const getSpdAmountSat = (
  p: PP.BankPayment,
  rates: FiatRates | null,
): number | null => {
  const amt = parseSpdAmount(getSpdField(p, "AM"));
  if (amt === null) return null;
  const cc = getSpdField(p, "CC").toUpperCase();
  if (cc === "SAT" || cc === "SATS") return Math.round(amt);
  const k = RATES[cc];
  const r = rates && k ? rates[k] : null;
  if (!r || r <= 0) return null;
  const sat = Math.round((amt / r) * 1e8);
  return Number.isFinite(sat) && sat > 0 ? sat : null;
};
const LABELS: Record<PP.BankPaymentFieldKey, I18nKey> = {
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
export const getFieldLabelKey = (
  fmt: PP.BankPaymentFormat,
  k: PP.BankPaymentFieldKey,
): I18nKey => (fmt === "pix" && k === "ACC" ? "spdPaymentPixKey" : LABELS[k]);
export const buildSpdRows = (p: PP.BankPayment, t: Translate) =>
  PP.getBankPaymentEditableFieldKeys(p.format).flatMap((key) => {
    const value = disp(p, key);
    return value
      ? [{ key, label: t(getFieldLabelKey(p.format, key)), value }]
      : [];
  });
export const createDraftFields = (p: PP.BankPayment): BankPaymentFields =>
  Object.fromEntries(
    ["CC", "AM", ...PP.getBankPaymentEditableFieldKeys(p.format)].map((k) => [
      k,
      disp(p, k),
    ]),
  );
const ERR: Record<string, readonly [string, I18nKey]> = {
  "bank-payment-invalid-account": ["ACC", "spdPaymentInvalidAccount"],
  "bank-payment-invalid-amount": ["AM", "spdPaymentInvalidAmount"],
  "bank-payment-invalid-bic": ["BIC", "spdPaymentInvalidBic"],
  "bank-payment-invalid-city": ["CITY", "spdPaymentInvalidCity"],
  "bank-payment-invalid-message": ["MSG", "spdPaymentInvalidMessage"],
  "bank-payment-invalid-recipient": ["RN", "spdPaymentInvalidRecipient"],
  "bank-payment-invalid-reference": ["RF", "spdPaymentInvalidReference"],
  "spd-missing-account": ["ACC", "spdPaymentMissingAccount"],
};
export const applyBankPaymentEdits = (
  p: PP.BankPayment,
  fields: BankPaymentFields | null,
) => {
  if (!fields) return { error: null, payment: p };
  try {
    return { error: null, payment: PP.updateBankPaymentFields(p, fields) };
  } catch (e) {
    const hit = e instanceof Error ? ERR[e.message] : undefined;
    return {
      error: hit
        ? { field: hit[0], key: hit[1] }
        : { field: null, key: "spdPaymentEditInvalid" as const },
      payment: null,
    };
  }
};
export const bankPaymentAmountText = (a: {
  amount: number | null;
  amountSat: number | null;
  currency: string;
  displayCurrency: DisplayCurrency;
  displayUnit: string;
  formatDisplayedAmountText: (amountSat: number) => string;
  lang: Lang;
}): string =>
  a.displayCurrency === "hidden" && a.amount !== null
    ? "*****"
    : a.amount !== null && a.currency === a.displayCurrency
      ? `~${formatInteger(Math.round(a.amount), a.lang)} ${a.displayUnit}`
      : a.amountSat === null
        ? ""
        : a.formatDisplayedAmountText(a.amountSat);
