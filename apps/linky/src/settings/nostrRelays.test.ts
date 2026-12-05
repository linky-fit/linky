import bundledRecommendedRelays from "@linky-fit/linky-site/recommended-relays.json";
import { nostrRelayConfigFromEnv } from "@linky-fit/linky-core/platform/appConfig";
import { memoryKv } from "@linky-fit/linky-core/testing/appRegistry";
import { makeNostrRelays } from "@linky-fit/linky-core/utils/nostrRelays";
import {
  loadRecommendedRelays,
  RecommendedRelayLists,
} from "@linky-fit/linky-core/utils/recommendedRelays";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";

/** The relays of a build with these `EXPO_PUBLIC_NOSTR_RELAYS` and insecure-localhost settings. */
const relaysOf = (pinned = "", allowInsecureLocalhost = false) =>
  makeNostrRelays(nostrRelayConfigFromEnv(pinned, allowInsecureLocalhost));

const recommended = {
  nostr: ["wss://nos.lol", "wss://nostr.linky.fit"],
  evolu: [],
  retiredNostr: ["wss://relay.retired.example"],
};

describe("recommended Nostr relays", () => {
  it("puts the recommended relays first, keeps the user's, drops retired ones", () => {
    const relays = relaysOf();
    expect(
      relays.withRecommendedNostrRelays(
        [
          "wss://custom.example",
          "wss://nos.lol/",
          "wss://relay.retired.example/",
          "broken",
        ],
        recommended,
      ),
    ).toEqual([
      "wss://nos.lol",
      "wss://nostr.linky.fit",
      "wss://custom.example",
    ]);
    expect(relays.isRecommendedNostrRelay("wss://nos.lol/", recommended)).toBe(
      true,
    );
    expect(
      relays.isRecommendedNostrRelay("wss://custom.example", recommended),
    ).toBe(false);
  });

  it("keeps environment overrides isolated from production", () => {
    expect(
      relaysOf("ws://localhost:7777", true).withRecommendedNostrRelays(
        ["wss://relay.retired.example"],
        recommended,
      ),
    ).toEqual(["ws://localhost:7777", "wss://relay.retired.example"]);
  });

  it("falls back to the recommendation bundled with the build", () => {
    const bundled = Schema.decodeUnknownSync(RecommendedRelayLists)(
      bundledRecommendedRelays,
    );
    expect(
      relaysOf().recommendedNostrRelays(
        loadRecommendedRelays(memoryKv().kv, bundled),
      ),
    ).toContain("wss://nostr.linky.fit");
  });
});

it("filters insecure and malformed URLs before cache persistence and connection", () => {
  const relays = relaysOf();
  const { kv } = memoryKv();
  relays.saveCachedRelayLists(kv, "alice", {
    relayUrls: [
      "ws://localhost:7777",
      "ws://attacker.example",
      "broken",
      "wss://relay.example",
    ],
    relaysUpdatedAt: null,
    dmRelaysUpdatedAt: null,
  });
  expect(relays.loadCachedRelayLists(kv, "alice")?.relayUrls).toEqual([
    "wss://relay.example",
  ]);
  expect(relays.isRelayUrl("ws://localhost:7777")).toBe(false);
});
