import { describe, expect, it } from "vitest";
import { memoryKeyValueStorage } from "../testing/keyValueStorage";
import { makeEvoluRelaySettings } from "./evoluRelaySettings";

const recommended = [
  "wss://evolu.eu.freedomrelay.dev",
  "wss://evolu.linky.fit",
];
const free = "wss://free.evoluhq.com";
const custom = "wss://sync.example.com";
const userKey = "linky.evoluServers.user.v1";
const legacyKey = "linky.evoluServers.v1";
const legacyRemovedKey = "linky.evoluServers.defaultRemoved.v1";
const disabledKey = "linky.evoluServers.disabled.v1";

const open = (
  kv: ReturnType<typeof memoryKeyValueStorage>,
  {
    envDefaults = [],
    hasStoredAccount = false,
  }: {
    envDefaults?: ReadonlyArray<string>;
    hasStoredAccount?: boolean;
  } = {},
) =>
  makeEvoluRelaySettings(kv, {
    envDefaults,
    recommended,
    hasStoredAccount,
  });

describe("Evolu relay list", () => {
  it("keeps the recommended relays when saving a custom relay and reopening", () => {
    const kv = memoryKeyValueStorage();
    open(kv).setUrls([custom]);
    const reopened = open(kv);
    const configured = [...recommended, custom];
    expect(reopened.configuredUrls()).toEqual(configured);
    expect(configured.map(reopened.isRecommended)).toEqual(
      configured.map((url) => recommended.includes(url)),
    );
  });
});

describe("upgrade to recommended relays", () => {
  it("keeps the untouched old defaults that are not recommended as the user's", () => {
    const kv = memoryKeyValueStorage();
    const settings = open(kv, { hasStoredAccount: true });
    expect(kv.getItem(userKey)).toBe(JSON.stringify([free]));
    expect(settings.activeUrls()).toEqual([...recommended, free]);
  });

  it("migrates once and keeps disabled relays offline", () => {
    const kv = memoryKeyValueStorage({
      [legacyKey]: JSON.stringify([custom]),
      [legacyRemovedKey]: "true",
      [disabledKey]: JSON.stringify([recommended[0]]),
    });
    open(kv);
    kv.setItem(legacyKey, JSON.stringify([free]));
    const settings = open(kv);
    expect(settings.activeUrls()).toEqual([recommended[1], custom]);
  });
});
