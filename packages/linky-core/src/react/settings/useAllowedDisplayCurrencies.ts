import { useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import { reportAppLog } from "../../inspector/appLog";
import type { DisplayCurrency } from "../../utils/displayAmounts";
import { toggleDisplayCurrency } from "../../lib/displayCurrenciesSetting";
import { runWrite, type WriteOutcome } from "../../lib/storeWrite";
import { allowedDisplayCurrenciesAtom } from "../../state/shell/displayPrefs";
import { useSettingsRepository } from "../useLinksync";

/** The display currencies enabled in Settings, synced across the user's devices. */
export const useAllowedDisplayCurrencies = () => {
  const settingsRepository = useSettingsRepository();
  const allowedDisplayCurrencies = useAtomValue(allowedDisplayCurrenciesAtom);

  const setAllowedDisplayCurrencies = React.useCallback(
    (next: DisplayCurrency[]): Promise<WriteOutcome> => {
      reportAppLog({
        tag: "settings.displayCurrencies",
        summary: `Display currencies set to ${next.join(", ")}`,
        payload: { displayCurrencies: next },
      });
      return runWrite(settingsRepository.set("displayCurrencies", next));
    },
    [settingsRepository],
  );

  const toggleAllowedDisplayCurrency = React.useCallback(
    (currency: DisplayCurrency) => {
      const next = toggleDisplayCurrency(allowedDisplayCurrencies, currency);
      if (next === allowedDisplayCurrencies) return;
      void setAllowedDisplayCurrencies(next);
    },
    [allowedDisplayCurrencies, setAllowedDisplayCurrencies],
  );

  return {
    allowedDisplayCurrencies,
    setAllowedDisplayCurrencies,
    toggleAllowedDisplayCurrency,
  };
};
