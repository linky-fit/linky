import { describe, expect, it } from "vitest";
import { memoryKeyValueStorage } from "../testing/keyValueStorage";
import {
  makeEvoluRelaySettings,
  normalizeEvoluRelayUrl,
} from "./evoluRelaySettings";
import type { LinkyEvoluEvent } from "./linkyEvolu";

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
    onEvent,
  }: {
    envDefaults?: ReadonlyArray<string>;
    hasStoredAccount?: boolean;
    onEvent?: (event: LinkyEvoluEvent) => void;
  } = {},
) =>
  makeEvoluRelaySettings(kv, {
    envDefaults,
    recommended,
    hasStoredAccount,
    ...(onEvent ? { onEvent } : {}),
  });

describe("normalizeEvoluRelayUrl", () => {
  it.each([
    ["wss://relay.example/sync/?a=1#x", "wss://relay.example/sync"],
    ["https://relay.example", null],
    ["", null],
  ])("normalizes %j to %j", (input, expected) => {
    expect(normalizeEvoluRelayUrl(input)).toBe(expected);
  });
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
    const events: LinkyEvoluEvent[] = [];
    const settings = open(kv, {
      hasStoredAccount: true,
      onEvent: (event) => events.push(event),
    });
    expect(kv.getItem(userKey)).toBe(JSON.stringify([free]));
    expect(settings.activeUrls()).toEqual([...recommended, free]);
    expect(events).toEqual([
      {
        _tag: "UserRelaysMigrated",
        legacyServerUrls: [],
        defaultsRemoved: false,
        isExistingInstall: true,
      },
    ]);
  });

  it("keeps a customized selection without the recommended relays", () => {
    const kv = memoryKeyValueStorage({
      [legacyKey]: JSON.stringify([custom, recommended[1]]),
      [legacyRemovedKey]: "true",
    });
    expect(open(kv).activeUrls()).toEqual([...recommended, custom]);
    expect(kv.getItem(userKey)).toBe(JSON.stringify([custom]));
  });

  it("migrates once and keeps disabled relays offline", () => {
    const kv = memoryKeyValueStorage({
      [legacyKey]: JSON.stringify([custom]),
      [legacyRemovedKey]: "true",
      [disabledKey]: JSON.stringify([recommended[0]]),
    });
    open(kv);
    kv.setItem(legacyKey, JSON.stringify([free]));
    const events: LinkyEvoluEvent[] = [];
    const settings = open(kv, { onEvent: (event) => events.push(event) });
    expect(settings.activeUrls()).toEqual([recommended[1], custom]);
    expect(events).toEqual([]);
  });

  it("does not keep the old defaults when the environment overrides them", () => {
    const kv = memoryKeyValueStorage();
    open(kv, { envDefaults: ["ws://localhost:4001"], hasStoredAccount: true });
    expect(kv.getItem(userKey)).toBe("[]");
  });
});
