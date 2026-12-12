import { decodeFiatRates } from "@linky-fit/linkshu";
import { AsyncResult, Atom } from "effect/reactivity";
import { resolveDisplayCurrencies } from "../../lib/displayCurrenciesSetting";
import * as C from "../../utils/constants";
import type { FiatRates } from "../../utils/displayAmounts";
import { readStoredLang, storeLang } from "../../utils/lang";
import * as St from "../../utils/storage";
import { asyncVal, keepRead, kvSeededAtom, platformAtom } from "../platform";
import { liveSettingAtom } from "../session/settings";
export const displayPrefsAtom = kvSeededAtom(
  (kv, { device }) => ({
    lang: readStoredLang(kv, device.preferredLanguage()),
    displayCurrency: St.getInitialDisplayCurrency(
      kv,
      device.preferredLanguage(),
    ),
    decimalAmountInputEnabled: St.getInitialDecimalAmountInputEnabled(kv),
  }),
  (kv, p) => {
    storeLang(kv, p.lang);
    kv.setItem(C.DISPLAY_CURRENCY_STORAGE_KEY, p.displayCurrency);
    kv.setItem(
      C.UNIT_TOGGLE_STORAGE_KEY,
      p.displayCurrency === "btc" ? "1" : "0",
    );
    kv.setItem(
      C.DECIMAL_AMOUNT_INPUT_STORAGE_KEY,
      p.decimalAmountInputEnabled ? "1" : "0",
    );
  },
  { persistSeed: true },
);
const deviceCurrAtom = keepRead((get) => {
  const { kv, device } = get(platformAtom);
  return St.getInitialAllowedDisplayCurrencies(kv, device.preferredLanguage());
});
const currSettingAtom = liveSettingAtom("displayCurrencies");
export const loadedDisplayCurrenciesAtom = Atom.readable((get) => {
  const s = get(currSettingAtom);
  return AsyncResult.isInitial(s)
    ? undefined
    : resolveDisplayCurrencies(asyncVal(s), get(deviceCurrAtom));
});
export const allowedDisplayCurrenciesAtom = Atom.readable((get) =>
  resolveDisplayCurrencies(asyncVal(get(currSettingAtom)), get(deviceCurrAtom)),
);
export const fiatRatesAtom = kvSeededAtom((kv): FiatRates | null =>
  decodeFiatRates(kv.getItem(C.FIAT_RATES_CACHE_STORAGE_KEY)),
);
