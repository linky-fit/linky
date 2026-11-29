import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import {
  applyAmountInputKey,
  applyAmountInputKeyWithDraft,
  formatDisplayAmountParts,
  formatDisplayAmountText,
  getDisplayUnitLabel,
  getNextDisplayCurrency,
  isFiatDisplayCurrency,
} from "../utils/displayAmounts";
import {
  allowedDisplayCurrenciesAtom,
  displayPrefsAtom,
  fiatRatesAtom,
} from "../state/shell/displayPrefs";

/** Amounts in the user's display currency, and the amount keypad's input rules. */
export const useDisplayAmounts = () => {
  const { decimalAmountInputEnabled, displayCurrency, lang } =
    useAtomValue(displayPrefsAtom);
  const fiatRates = useAtomValue(fiatRatesAtom);
  return React.useMemo(() => {
    const options = { displayCurrency, fiatRates, lang };
    // Bitcoin amounts are fractions, so ₿ always takes decimals.
    const decimalAmountInputKeyVisible =
      displayCurrency === "btc" ||
      (decimalAmountInputEnabled &&
        isFiatDisplayCurrency(displayCurrency) &&
        fiatRates !== null);
    return {
      applyAmountInputKey: (currentAmount: string, key: string) =>
        applyAmountInputKey(currentAmount, key, options),
      applyAmountInputKeyWithDraft: (
        currentAmount: string,
        currentDisplayValue: string | null,
        key: string,
      ) =>
        applyAmountInputKeyWithDraft(
          currentAmount,
          currentDisplayValue,
          key,
          options,
          decimalAmountInputKeyVisible,
        ),
      decimalAmountInputEnabled,
      decimalAmountInputKeyVisible,
      displayCurrency,
      displayUnit: getDisplayUnitLabel(displayCurrency, lang),
      fiatRates,
      formatDisplayedAmountParts: (amountSat: number) =>
        formatDisplayAmountParts(amountSat, options),
      formatDisplayedAmountText: (amountSat: number) =>
        formatDisplayAmountText(amountSat, options),
    };
  }, [decimalAmountInputEnabled, displayCurrency, fiatRates, lang]);
};

/** The display currencies enabled in Settings, and a step to the next one. */
export const useDisplayCurrencyCycle = () => {
  const allowedDisplayCurrencies = useAtomValue(allowedDisplayCurrenciesAtom);
  const setPrefs = useAtomSet(displayPrefsAtom);
  const cycleDisplayCurrency = React.useCallback(
    () =>
      setPrefs((prefs) => ({
        ...prefs,
        displayCurrency: getNextDisplayCurrency(
          prefs.displayCurrency,
          allowedDisplayCurrencies,
        ),
      })),
    [allowedDisplayCurrencies, setPrefs],
  );
  return { allowedDisplayCurrencies, cycleDisplayCurrency };
};
