import type { RelayUrl } from "@linky-fit/linkstr";
import { nostrRelayConfigFromEnv } from "@linky-fit/linky-core/platform/appConfig";
import { makeNostrRelays } from "@linky-fit/linky-core/utils/nostrRelays";
import {
  loadRecommendedRelays,
  type RecommendedRelays,
} from "@linky-fit/linky-core/utils/recommendedRelays";
import { localStorageKv } from "./storage";
import { bundledRecommendedRelays } from "./bundledRecommendedRelays";
import {
  allowInsecureLocalhostRelays,
  envNostrRelays,
  envNostrSearchRelays,
} from "../platform/buildEnv";

export { relayIdentity } from "@linky-fit/linky-core/utils/nostrRelays";

/** The build's relay settings, as `AppConfig.nostrRelays`. */
export const nostrRelayConfig = nostrRelayConfigFromEnv(
  envNostrRelays,
  allowInsecureLocalhostRelays,
  envNostrSearchRelays,
);

const relays = makeNostrRelays(nostrRelayConfig);

export const ALLOW_INSECURE_LOCALHOST_RELAYS = allowInsecureLocalhostRelays;

export const {
  isRelayUrl,
  isRecommendedNostrRelay,
  withRecommendedNostrRelays,
} = relays;

export const recommendedNostrRelays = (
  recommended: RecommendedRelays = loadRecommendedRelays(
    localStorageKv,
    bundledRecommendedRelays,
  ),
): RelayUrl[] => relays.recommendedNostrRelays(recommended);

export const NOSTR_SEARCH_RELAYS: ReadonlyArray<RelayUrl> = relays.searchRelays;

export const loadCachedRelayLists = (pubkey: string) =>
  relays.loadCachedRelayLists(localStorageKv, pubkey);

export const saveCachedRelayLists = (
  pubkey: string,
  lists: Parameters<typeof relays.saveCachedRelayLists>[2],
): void => relays.saveCachedRelayLists(localStorageKv, pubkey, lists);
