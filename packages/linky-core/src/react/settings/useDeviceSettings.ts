import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import type { DisplayCurrency } from "../../utils/displayAmounts";
import { nowSeconds } from "../../utils/time";
import { seenReceiptsEnabledAtSecAtom } from "../../state/shell/devicePrefs";
import {
  allowedDisplayCurrenciesAtom,
  displayPrefsAtom,
} from "../../state/shell/displayPrefs";
import { useAllowedDisplayCurrencies } from "./useAllowedDisplayCurrencies";

/** The display currency, the currencies Settings enables and the keypad's decimal input. */
export const useDisplaySettings = () => {
  const [{ decimalAmountInputEnabled, displayCurrency }, setPrefs] =
    useAtom(displayPrefsAtom);
  const allowed = useAllowedDisplayCurrencies();
  const allowedDisplayCurrencies = allowed.allowedDisplayCurrencies;
  const setDisplayCurrency = React.useCallback(
    (currency: DisplayCurrency) => {
      if (!allowedDisplayCurrencies.includes(currency)) return;
      setPrefs((prefs) => ({ ...prefs, displayCurrency: currency }));
    },
    [allowedDisplayCurrencies, setPrefs],
  );
  const toggleDecimalAmountInput = React.useCallback(
    () =>
      setPrefs((prefs) => ({
        ...prefs,
        decimalAmountInputEnabled: !prefs.decimalAmountInputEnabled,
      })),
    [setPrefs],
  );
  return {
    ...allowed,
    decimalAmountInputEnabled,
    displayCurrency,
    setDisplayCurrency,
    toggleDecimalAmountInput,
  };
};

/**
 * Keeps the display currency among the enabled ones when Settings or another
 * device disables it. Mounted once by the shell.
 */
export const useDisplayCurrencyGuard = (): void => {
  const allowedDisplayCurrencies = useAtomValue(allowedDisplayCurrenciesAtom);
  const [{ displayCurrency }, setPrefs] = useAtom(displayPrefsAtom);
  React.useEffect(() => {
    if (allowedDisplayCurrencies.includes(displayCurrency)) return;
    setPrefs((prefs) => ({
      ...prefs,
      displayCurrency: allowedDisplayCurrencies[0] ?? "sat",
    }));
  }, [allowedDisplayCurrencies, displayCurrency, setPrefs]);
};

export const useSeenReceiptsSetting = () => {
  const [enabledAtSec, setEnabledAtSec] = useAtom(seenReceiptsEnabledAtSecAtom);
  // Enabling records the baseline: only messages newer than it are ever
  // reported as seen, so pre-enable history stays unreported.
  const toggleSendReadReceipts = React.useCallback(
    () =>
      setEnabledAtSec((current) => (current === null ? nowSeconds() : null)),
    [setEnabledAtSec],
  );
  return {
    sendReadReceiptsEnabled: enabledAtSec !== null,
    toggleSendReadReceipts,
  };
};
