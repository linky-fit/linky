import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import { useCallback, useEffect } from "react";
import { reportAppLog } from "../../inspector/appLog";
import { runWrite } from "../../lib/storeWrite";
import { seenReceiptsEnabledAtSecAtom } from "../../state/shell/devicePrefs";
import * as dp from "../../state/shell/displayPrefs";
import type { DisplayCurrency } from "../../utils/displayAmounts";
import { nowSeconds } from "../../utils/time";
import { useSettingsRepository } from "../useLinksync";

export const useDisplaySettings = () => {
  const [{ decimalAmountInputEnabled, displayCurrency }, setPrefs] = useAtom(
    dp.displayPrefsAtom,
  );
  const repo = useSettingsRepository();
  const setAllowedDisplayCurrencies = useCallback(
    (next: DisplayCurrency[]) => {
      reportAppLog({
        tag: "settings.displayCurrencies",
        summary: `Display currencies set to ${next.join(", ")}`,
        payload: { displayCurrencies: next },
      });
      return runWrite(repo.set("displayCurrencies", next));
    },
    [repo],
  );
  const toggleDecimalAmountInput = () =>
    setPrefs((p) => ({
      ...p,
      decimalAmountInputEnabled: !p.decimalAmountInputEnabled,
    }));
  return {
    decimalAmountInputEnabled,
    displayCurrency,
    setAllowedDisplayCurrencies,
    toggleDecimalAmountInput,
  };
};
export const useDisplayCurrencyGuard = () => {
  const allowed = useAtomValue(dp.allowedDisplayCurrenciesAtom);
  const [{ displayCurrency }, setPrefs] = useAtom(dp.displayPrefsAtom);
  useEffect(() => {
    if (!allowed.includes(displayCurrency))
      setPrefs((p) => ({ ...p, displayCurrency: allowed[0] ?? "sat" }));
  }, [allowed, displayCurrency, setPrefs]);
};
export const useSeenReceiptsSetting = () => {
  const [at, setAt] = useAtom(seenReceiptsEnabledAtSecAtom);
  const toggleSendReadReceipts = () =>
    setAt((c) => (c === null ? nowSeconds() : null));
  return { sendReadReceiptsEnabled: at !== null, toggleSendReadReceipts };
};
