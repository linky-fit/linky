import React from "react";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { DISPLAY_ALLOWED_CURRENCIES_STORAGE_KEY } from "../../utils/constants";
import { platformAtom } from "../../state/platform";
import { allowedDisplayCurrenciesAtom } from "../../state/shell/displayPrefs";

/** Mirrors the synced display currencies into device storage; mounted once by the shell. */
export const useAppPreferences = (): void => {
  const { kv } = useAtomValue(platformAtom);
  const allowedDisplayCurrencies = useAtomValue(allowedDisplayCurrenciesAtom);
  React.useEffect(() => {
    kv.setItem(
      DISPLAY_ALLOWED_CURRENCIES_STORAGE_KEY,
      JSON.stringify(allowedDisplayCurrencies),
    );
  }, [allowedDisplayCurrencies, kv]);
};
