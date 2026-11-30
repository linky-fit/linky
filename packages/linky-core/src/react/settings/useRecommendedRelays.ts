import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import { Schema } from "effect";
import React from "react";
import { reportAppLog } from "../../inspector/appLog";
import {
  loadRecommendedRelays,
  RecommendedRelayLists,
  saveRecommendedRelays,
  withFetchedRecommendedRelays,
  type RecommendedRelays,
} from "../../utils/recommendedRelays";
import type { KeyValuePort } from "../../platform/ports";
import { platformAtom } from "../../state/platform";
import { recommendedRelaysAtom } from "../../state/messages/relays";

const RECOMMENDED_RELAYS_URL = "https://linky.fit/recommended-relays";
const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;

const fetchRecommendedRelays = async (
  kv: KeyValuePort,
  bundled: typeof RecommendedRelayLists.Type,
): Promise<RecommendedRelays | null> => {
  try {
    const response = await fetch(RECOMMENDED_RELAYS_URL);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const fetched = Schema.decodeUnknownSync(RecommendedRelayLists)(
      await response.json(),
    );
    const next = withFetchedRecommendedRelays(
      loadRecommendedRelays(kv, bundled),
      fetched,
    );
    saveRecommendedRelays(kv, next);
    reportAppLog({
      tag: "recommendedRelays.fetched",
      summary: "Fetched the recommended Nostr and Evolu relays",
      payload: next,
    });
    return next;
  } catch (error) {
    reportAppLog({
      tag: "recommendedRelays.fetchFailed",
      summary: "Fetching the recommended relays failed; using the cached list",
      payload: { error },
    });
    return null;
  }
};

/**
 * The cached recommendation, refreshed at launch and once a day.
 * `usesEnvRelays`: the build points at local services, so it never fetches.
 */
export const useRecommendedRelays = (
  networkEnabled: boolean,
  usesEnvRelays: boolean,
): {
  recommendedRelays: RecommendedRelays;
  unretireNostrRelay: (isSameRelay: (url: string) => boolean) => void;
} => {
  const { kv, config } = useAtomValue(platformAtom);
  const [relays, setRelays] = useAtom(recommendedRelaysAtom);

  // A user may add a retired relay back on purpose.
  const unretireNostrRelay = React.useCallback(
    (isSameRelay: (url: string) => boolean) => {
      const current = loadRecommendedRelays(kv, config.recommendedRelays);
      if (!current.retiredNostr.some(isSameRelay)) return;
      const next = {
        ...current,
        retiredNostr: current.retiredNostr.filter((url) => !isSameRelay(url)),
      };
      saveRecommendedRelays(kv, next);
      setRelays(next);
    },
    [config.recommendedRelays, kv, setRelays],
  );

  React.useEffect(() => {
    if (!networkEnabled || usesEnvRelays) return;
    let cancelled = false;
    const refresh = () => {
      void fetchRecommendedRelays(kv, config.recommendedRelays).then((next) => {
        if (next === null || cancelled) return;
        // Keep the identity when nothing changed so relay runtimes are not rebuilt.
        setRelays((current) =>
          JSON.stringify(current) === JSON.stringify(next) ? current : next,
        );
      });
    };
    refresh();
    const intervalId = setInterval(refresh, REFRESH_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, [config.recommendedRelays, kv, networkEnabled, setRelays, usesEnvRelays]);

  return { recommendedRelays: relays, unretireNostrRelay };
};
