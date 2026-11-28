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

const splitRelayList = (value: string | undefined): string[] =>
  (value ?? "").split(",").map((url) => url.trim());

/** The build's relay settings, as `AppConfig.nostrRelays`. */
export const nostrRelayConfig = nostrRelayConfigFromEnv(
  envNostrRelays,
  allowInsecureLocalhostRelays,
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

// NIP-50 relays for profile text search; the default read relays do not
// index kind-0 content, so contact search would find nothing without them.
const DEFAULT_NOSTR_SEARCH_RELAYS = [
  "wss://search.nos.today",
  "wss://nostr.wine",
];

const envSearchRelays = Array.from(
  new Set(splitRelayList(envNostrSearchRelays).filter(isRelayUrl)),
);

export const NOSTR_SEARCH_RELAYS: ReadonlyArray<RelayUrl> =
  envSearchRelays.length > 0
    ? envSearchRelays
    : DEFAULT_NOSTR_SEARCH_RELAYS.filter(isRelayUrl);

export const loadCachedRelayLists = (pubkey: string) =>
  relays.loadCachedRelayLists(localStorageKv, pubkey);

export const saveCachedRelayLists = (
  pubkey: string,
  lists: Parameters<typeof relays.saveCachedRelayLists>[2],
): void => relays.saveCachedRelayLists(localStorageKv, pubkey, lists);
