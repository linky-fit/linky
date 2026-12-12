import * as RP from "@linky-fit/recurring-payment";
import * as DA from "../utils/displayAmounts";
import { normalizeLocale } from "../utils/formatting";
const parseNum = (v: string) => {
  const n = v.trim().replace(",", ".");
  if (!/^\d+(?:\.\d*)?$/.test(n)) return null;
  const p = Number.parseFloat(n);
  return Number.isFinite(p) && p > 0 ? p : null;
};
export const recurringAmountFromInput = (i: {
  amountSat: string;
  displayCurrency: DA.DisplayCurrency;
  displayValue: string | null;
  fiatRates: DA.FiatRates | null;
}): RP.RecurringAmount | null => {
  const sat = Number.parseInt(i.amountSat.trim(), 10);
  const ok = Number.isFinite(sat) && sat > 0;
  if (!DA.isFiatDisplayCurrency(i.displayCurrency))
    return ok ? { amount: sat, unit: "sat" } : null;
  const fiat =
    (i.displayValue === null ? null : parseNum(i.displayValue)) ??
    (ok && i.fiatRates
      ? DA.convertSatToFiat(sat, i.displayCurrency, i.fiatRates)
      : null);
  return fiat === null ? null : RP.fiatRecurringAmount(fiat, i.displayCurrency);
};
const fmts = new Map<string, Intl.NumberFormat>();
const fmtFiat = (v: number, lang?: string) => {
  const loc = normalizeLocale(lang);
  let f = fmts.get(loc);
  if (!f)
    fmts.set(
      loc,
      (f = new Intl.NumberFormat(loc, {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      })),
    );
  return f.format(v);
};
export const formatRecurringAmountText = (
  amt: RP.RecurringAmount,
  o: {
    displayCurrency: DA.DisplayCurrency;
    fiatRates: DA.FiatRates | null;
    formatSat: (sat: number) => DA.DisplayAmountParts;
    lang?: string;
  },
): string => {
  const parts: DA.DisplayAmountParts = (() => {
    if (o.displayCurrency === "hidden") return o.formatSat(0);
    if (RP.isFiatRecurringAmount(amt) && amt.unit === o.displayCurrency)
      return {
        amountText: fmtFiat(RP.recurringFiatValue(amt), o.lang),
        approxPrefix: "",
        unitLabel: DA.getDisplayUnitLabel(amt.unit, o.lang),
      };
    const sat = RP.recurringAmountSat(amt, o.fiatRates);
    if (sat === null)
      return {
        amountText: "…",
        approxPrefix: "",
        unitLabel: DA.getDisplayUnitLabel(o.displayCurrency, o.lang),
      };
    const p = o.formatSat(sat);
    return RP.isFiatRecurringAmount(amt) && !p.approxPrefix
      ? { ...p, approxPrefix: "~" }
      : p;
  })();
  return [`${parts.approxPrefix}${parts.amountText}`, parts.unitLabel.trim()]
    .filter(Boolean)
    .join(" ");
};
