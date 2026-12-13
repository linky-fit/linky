import { nostrRelayConfigFromEnv } from "@linky-fit/linky-core/platform/appConfig";
import { memoryKv } from "@linky-fit/linky-core/testing/appRegistry";
import { makeNostrRelays } from "@linky-fit/linky-core/utils/nostrRelays";
import { expect, it } from "vitest";

it("filters insecure and malformed URLs before cache persistence and connection", () => {
  const relays = makeNostrRelays(nostrRelayConfigFromEnv("", false));
  const { kv } = memoryKv();
  const relayUrls = [
    "ws://localhost:7777",
    "ws://attacker.example",
    "broken",
    "wss://relay.example",
  ];
  relays.saveCachedRelayLists(kv, "alice", {
    relayUrls,
    relaysUpdatedAt: null,
    dmRelaysUpdatedAt: null,
  });
  expect(relays.loadCachedRelayLists(kv, "alice")?.relayUrls).toEqual([
    "wss://relay.example",
  ]);
  expect(relays.isRelayUrl("ws://localhost:7777")).toBe(false);
});
