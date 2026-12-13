import { useAtomValue } from "@linky-fit/linkstr-react";
import { useEffect } from "react";
import { platformAtom } from "../../state/platform";
import { allowedDisplayCurrenciesAtom } from "../../state/shell/displayPrefs";
import { DISPLAY_ALLOWED_CURRENCIES_STORAGE_KEY as KEY } from "../../utils/constants";

export const useAppPreferences = () => {
  const { kv } = useAtomValue(platformAtom);
  const xs = useAtomValue(allowedDisplayCurrenciesAtom);
  useEffect(() => kv.setItem(KEY, JSON.stringify(xs)), [kv, xs]);
};
