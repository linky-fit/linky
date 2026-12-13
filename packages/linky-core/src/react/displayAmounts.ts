import * as LR from "@linky-fit/linkstr-react";
import React from "react";
import * as DP from "../state/shell/displayPrefs";
import * as DA from "../utils/displayAmounts";

export const useDisplayAmounts = () => {
  const { decimalAmountInputEnabled, displayCurrency, lang } = LR.useAtomValue(
    DP.displayPrefsAtom,
  );
  const fiatRates = LR.useAtomValue(DP.fiatRatesAtom);
  return React.useMemo(() => {
    const o = { displayCurrency, fiatRates, lang };
    const dec =
      displayCurrency === "btc" ||
      (decimalAmountInputEnabled &&
        DA.isFiatDisplayCurrency(displayCurrency) &&
        fiatRates !== null);
    return {
      applyAmountInputKey: (c: string, k: string) =>
        DA.applyAmountInputKey(c, k, o),
      applyAmountInputKeyWithDraft: (c: string, d: string | null, k: string) =>
        DA.applyAmountInputKeyWithDraft(c, d, k, o, dec),
      decimalAmountInputEnabled,
      decimalAmountInputKeyVisible: dec,
      displayCurrency,
      displayUnit: DA.getDisplayUnitLabel(displayCurrency, lang),
      fiatRates,
      formatDisplayedAmountParts: (sat: number) =>
        DA.formatDisplayAmountParts(sat, o),
      formatDisplayedAmountText: (sat: number) =>
        DA.formatDisplayAmountText(sat, o),
    };
  }, [decimalAmountInputEnabled, displayCurrency, fiatRates, lang]);
};

export const useDisplayCurrencyCycle = () => {
  const allowedDisplayCurrencies = LR.useAtomValue(
    DP.allowedDisplayCurrenciesAtom,
  );
  const set = LR.useAtomSet(DP.displayPrefsAtom);
  const cycleDisplayCurrency = React.useCallback(
    () =>
      set((p) => ({
        ...p,
        displayCurrency: DA.getNextDisplayCurrency(
          p.displayCurrency,
          allowedDisplayCurrencies,
        ),
      })),
    [allowedDisplayCurrencies, set],
  );
  return { allowedDisplayCurrencies, cycleDisplayCurrency };
};
