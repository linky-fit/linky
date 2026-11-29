import { useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import type { DisplayCurrency } from "@linky-fit/linky-core/utils/displayAmounts";
import { toggleDisplayCurrency } from "@linky-fit/linky-core/lib/displayCurrenciesSetting";
import { runWrite } from "@linky-fit/linky-core/lib/storeWrite";
import { allowedDisplayCurrenciesAtom } from "@linky-fit/linky-core/state/shell/displayPrefs";
import { useSettingsRepository } from "@linky-fit/linky-core/react/useLinksync";

/** The display currencies enabled in Settings, synced across the user's devices. */
export const useAllowedDisplayCurrencies = () => {
  const settingsRepository = useSettingsRepository();
  const allowedDisplayCurrencies = useAtomValue(allowedDisplayCurrenciesAtom);

  const toggleAllowedDisplayCurrency = React.useCallback(
    (currency: DisplayCurrency) => {
      const next = toggleDisplayCurrency(allowedDisplayCurrencies, currency);
      if (next === allowedDisplayCurrencies) return;
      reportAppLog({
        tag: "settings.displayCurrencies",
        summary: `Display currencies set to ${next.join(", ")}`,
        payload: { displayCurrencies: next },
      });
      void runWrite(settingsRepository.set("displayCurrencies", next));
    },
    [allowedDisplayCurrencies, settingsRepository],
  );

  return { allowedDisplayCurrencies, toggleAllowedDisplayCurrency };
};
