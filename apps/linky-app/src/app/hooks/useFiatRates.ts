import {
  useFiatRatesSync as useCoreFiatRatesSync,
  type FiatRatesCache,
} from "@linky-fit/linky-core/react/wallet/useFiatRates";
import { useDeferredOnlineReady } from "@linky-fit/linky/platform/useDeferredOnlineReady.web";
import { safeLocalStorageGet, safeLocalStorageSet } from "../../utils/storage";

export { useFiatRates } from "@linky-fit/linky-core/react/wallet/useFiatRates";

const localStorageCache: FiatRatesCache = {
  getItem: safeLocalStorageGet,
  setItem: safeLocalStorageSet,
};

/** Refreshes the fiat rates cached in `localStorage`, once startup network work may begin. */
export const useFiatRatesSync = (): void =>
  useCoreFiatRatesSync(useDeferredOnlineReady(), localStorageCache);
