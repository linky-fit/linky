import { useAtomValue, useAtomSet } from "@linky-fit/linkstr-react";
import React from "react";
import {
  FIAT_RATES_CACHE_STORAGE_KEY,
  FIAT_RATES_TTL_MS,
} from "../../utils/constants";
import type { FiatRates } from "../../utils/displayAmounts";
import type { KeyValuePort } from "../../platform/ports";
import {
  decodeFiatRates,
  isFiatRatesStale,
  fetchFiatRates,
} from "@linky-fit/linkshu";
import { fiatRatesAtom } from "../../state/shell/displayPrefs";

/** Where the rates are cached between launches. */
export type FiatRatesCache = Pick<KeyValuePort, "getItem" | "setItem">;

export const useFiatRates = (): FiatRates | null => useAtomValue(fiatRatesAtom);

/**
 * Refreshes the cached fiat rates once they are stale, while startup network
 * work may run; the app shell runs it once.
 */
export const useFiatRatesSync = (
  canRunNetworkWork: boolean,
  cache: FiatRatesCache,
): void => {
  const setFiatRates = useAtomSet(fiatRatesAtom);

  React.useEffect(() => {
    const readCachedFiatRates = () =>
      decodeFiatRates(cache.getItem(FIAT_RATES_CACHE_STORAGE_KEY));

    let cancelled = false;
    let activeController: AbortController | null = null;

    const cached = readCachedFiatRates();
    setFiatRates(cached);

    if (!canRunNetworkWork) {
      return () => {
        cancelled = true;
        activeController?.abort();
      };
    }

    const syncRates = async () => {
      const cached = readCachedFiatRates();
      if (!cancelled) setFiatRates(cached);
      if (!isFiatRatesStale(cached)) return;

      const controller = new AbortController();
      activeController = controller;

      try {
        const next = await fetchFiatRates(controller.signal);
        if (!next || cancelled) return;
        cache.setItem(FIAT_RATES_CACHE_STORAGE_KEY, JSON.stringify(next));
        setFiatRates(next);
      } catch {
        // ignore rate fetch errors and keep the last cached value
      } finally {
        if (activeController === controller) activeController = null;
      }
    };

    void syncRates();
    const intervalId = setInterval(() => {
      void syncRates();
    }, FIAT_RATES_TTL_MS);

    return () => {
      cancelled = true;
      if (activeController) activeController.abort();
      clearInterval(intervalId);
    };
  }, [cache, canRunNetworkWork, setFiatRates]);
};
