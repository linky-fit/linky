import { RelayUrl } from "@linky-fit/linkstr";
import { Schema } from "effect";
import type { KeyValuePort } from "../platform/ports";
import { withRecommended, type RecommendedRelays } from "./recommendedRelays";
import { readKvJson, writeKvJson } from "./storage";

/** The build's Nostr relay settings. */
export interface NostrRelayConfig {
  /** Accepts plain `ws://` relays, which only a local stack runs. */
  readonly allowInsecureLocalhostRelays: boolean;
  /** Relays the build uses instead of the recommendation; empty keeps it. */
  readonly pinnedRelays: ReadonlyArray<string>;
}

export const relayIdentity = (url: string): string => new URL(url).href;

// Startup bootstrap cache of the user's published relay lists (kinds
// 10002/10050), so a cold launch connects to the last known set instead of
// the defaults and rarely needs a runtime rebuild. The signed nostr events
// stay authoritative; the timestamps let a fetch result that is older than
// the cache be recognized as a stale relay response.
const RELAY_CACHE_KEY_PREFIX = "linky.nostr_relays.v1";

const CachedRelayListsSchema = Schema.Struct({
  relayUrls: Schema.Array(Schema.String),
  relaysUpdatedAt: Schema.NullOr(Schema.Number),
  dmRelaysUpdatedAt: Schema.NullOr(Schema.Number),
});

type CachedRelayLists = typeof CachedRelayListsSchema.Type;

export const makeNostrRelays = ({
  allowInsecureLocalhostRelays,
  pinnedRelays,
}: NostrRelayConfig) => {
  const isRelayUrl = (value: string): value is RelayUrl =>
    Schema.is(RelayUrl)(value) &&
    (new URL(value).protocol === "wss:" || allowInsecureLocalhostRelays);

  const envRelays = Array.from(new Set(pinnedRelays.filter(isRelayUrl)));

  const recommendedNostrRelays = (
    recommended: RecommendedRelays,
  ): RelayUrl[] =>
    envRelays.length > 0 ? envRelays : recommended.nostr.filter(isRelayUrl);

  return {
    isRelayUrl,
    recommendedNostrRelays,

    isRecommendedNostrRelay: (
      url: string,
      recommended: RecommendedRelays,
    ): boolean =>
      isRelayUrl(url) &&
      recommendedNostrRelays(recommended).some(
        (relay) => relayIdentity(relay) === relayIdentity(url),
      ),

    /** The recommended relays plus the user's own, without retired ones. */
    withRecommendedNostrRelays: (
      urls: readonly string[],
      recommended: RecommendedRelays,
    ): string[] =>
      withRecommended(
        urls.filter(isRelayUrl),
        recommendedNostrRelays(recommended),
        envRelays.length > 0 ? [] : recommended.retiredNostr.filter(isRelayUrl),
        relayIdentity,
      ),

    loadCachedRelayLists: (
      kv: KeyValuePort,
      pubkey: string,
    ): CachedRelayLists | null => {
      const cached = readKvJson(
        kv,
        `${RELAY_CACHE_KEY_PREFIX}.${pubkey}`,
        Schema.NullOr(CachedRelayListsSchema),
        null,
      );
      if (cached === null) return null;
      const relayUrls = Array.from(
        new Set(cached.relayUrls.filter(isRelayUrl)),
      );
      if (relayUrls.length === 0) return null;
      return { ...cached, relayUrls };
    },

    saveCachedRelayLists: (
      kv: KeyValuePort,
      pubkey: string,
      lists: CachedRelayLists,
    ): void => {
      writeKvJson(kv, `${RELAY_CACHE_KEY_PREFIX}.${pubkey}`, {
        ...lists,
        relayUrls: lists.relayUrls.filter(isRelayUrl),
      });
    },
  };
};
