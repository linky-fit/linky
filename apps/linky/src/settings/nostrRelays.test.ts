import { nostrRelayConfigFromEnv } from "@linky-fit/linky-core/platform/appConfig";
import { memoryKv } from "@linky-fit/linky-core/testing/appRegistry";
import { makeNostrRelays } from "@linky-fit/linky-core/utils/nostrRelays";
import { expect, it } from "vitest";

/** The relays of a build with these `EXPO_PUBLIC_NOSTR_RELAYS` and insecure-localhost settings. */
const relaysOf = (pinned = "", allowInsecureLocalhost = false) =>
  makeNostrRelays(nostrRelayConfigFromEnv(pinned, allowInsecureLocalhost));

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
