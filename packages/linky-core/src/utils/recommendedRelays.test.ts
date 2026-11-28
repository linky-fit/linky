import { expect, it } from "vitest";
import {
  loadRecommendedRelays,
  saveRecommendedRelays,
  withFetchedRecommendedRelays,
} from "./recommendedRelays";

it("retires Nostr relays the endpoint stops recommending until it lists them again", () => {
  const first = withFetchedRecommendedRelays(
    {
      nostr: ["wss://a.example", "wss://b.example"],
      evolu: [],
      retiredNostr: [],
    },
    { nostr: ["wss://a.example"], evolu: ["wss://evolu.example"] },
  );
  expect(first).toEqual({
    nostr: ["wss://a.example"],
    evolu: ["wss://evolu.example"],
    retiredNostr: ["wss://b.example"],
  });
  expect(
    withFetchedRecommendedRelays(first, {
      nostr: ["wss://b.example"],
      evolu: [],
    }).retiredNostr,
  ).toEqual(["wss://a.example"]);
});

it("persists the fetched recommendation", () => {
  const items = new Map<string, string>();
  const kv = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
  const relays = { nostr: ["wss://a.example"], evolu: [], retiredNostr: [] };
  saveRecommendedRelays(kv, relays);
  expect(loadRecommendedRelays(kv, { nostr: [], evolu: [] })).toEqual(relays);
});
