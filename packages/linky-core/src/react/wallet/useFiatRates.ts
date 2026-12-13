import * as LS from "@linky-fit/linkshu";
import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { useEffect } from "react";
import type { KeyValuePort } from "../../platform/ports";
import { fiatRatesAtom } from "../../state/shell/displayPrefs";
import * as C from "../../utils/constants";

const KEY = C.FIAT_RATES_CACHE_STORAGE_KEY;
type KV = Pick<KeyValuePort, "getItem" | "setItem">;
export const useFiatRates = () => useAtomValue(fiatRatesAtom);
export const useFiatRatesSync = (canRunNetworkWork: boolean, cache: KV) => {
  const set = useAtomSet(fiatRatesAtom);
  useEffect(() => {
    const read = () => LS.decodeFiatRates(cache.getItem(KEY));
    set(read());
    if (!canRunNetworkWork) return;
    const ac = new AbortController();
    const sync = async () => {
      const cached = read();
      set(cached);
      if (!LS.isFiatRatesStale(cached)) return;
      const next = await LS.fetchFiatRates(ac.signal).catch(() => null);
      if (!next || ac.signal.aborted) return;
      cache.setItem(KEY, JSON.stringify(next));
      set(next);
    };
    void sync();
    const id = setInterval(() => void sync(), C.FIAT_RATES_TTL_MS);
    return () => {
      ac.abort();
      clearInterval(id);
    };
  }, [cache, canRunNetworkWork, set]);
};
