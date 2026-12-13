import {
  derivePubkey,
  encodeNpub,
  encodeNsec,
  NostrSecretKey,
} from "@linky-fit/linkstr";
import { BEACON_KEYS_STORAGE_KEY } from "@linky-fit/linky-core/lib/beaconKeys";
import type { SecretRead } from "@linky-fit/linky-core/platform/ports";
import {
  memoryKv,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { NOSTR_NSEC_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { boot } from "./boot";
import { IDENTITY_SWITCH_PENDING_STORAGE_KEY } from "./settings/identity/storedIdentitySwitch";

const phone = vi.hoisted(() => ({
  secrets: new Map<string, string>(),
  storeWorks: false,
  unreadable: new Set<string>(),
  removed: new Array<string>(),
  opened: 0,
  signOutPending: false,
  forgetSystemLinks: vi.fn(),
  stopNativeBeacon: vi.fn(),
  beaconStops: true,
}));
const device = memoryKv();
const read = async (key: string): Promise<SecretRead> => {
  if (phone.unreadable.has(key))
    return { _tag: "Unavailable", cause: "keychain locked" };
  const value = phone.secrets.get(key);
  return value === undefined ? { _tag: "Missing" } : { _tag: "Found", value };
};

vi.mock("./platform/ports", () => ({
  makePlatformPorts: () =>
    testPlatformPorts({
      kv: device.kv,
      secrets: { ...testPlatformPorts().secrets, read },
    }),
}));
vi.mock("./platform/secretStore", () => ({
  deviceSecretStore: {
    read: async (k: string) =>
      phone.storeWorks ? (phone.secrets.get(k) ?? null) : null,
    writeSet: async (entries: Readonly<Record<string, string>>) => {
      if (!phone.storeWorks) throw new Error("keychain refused the write");
      for (const [k, v] of Object.entries(entries)) phone.secrets.set(k, v);
    },
    remove: async (k: string) => {
      phone.removed.push(k);
      if (phone.storeWorks) phone.secrets.delete(k);
    },
  },
}));
vi.mock("./platform/deviceData", () => ({
  finishPendingSignOut: async () => "none",
  isSignOutPending: () => phone.signOutPending,
}));
vi.mock("./links/systemLinks", () => ({
  forgetSystemLinks: phone.forgetSystemLinks,
}));
vi.mock("./beacon/beaconStore", () => ({
  stopNativeBeacon: phone.stopNativeBeacon,
  stopNativeBeaconConfirmed: async () => phone.beaconStops,
  beaconStore: {},
}));
vi.mock("./platform/appLanguage", () => ({ showAppLanguage: () => {} }));
vi.mock("./platform/evoluRun", () => ({ createEvoluRun: () => ({}) }));
vi.mock("./platform/bootGuard", () => import("./platform/bootGuard.native"));
vi.mock("./settings/identity/pendingIdentitySync", () => ({
  syncFinishedIdentitySwitch: () => {},
}));
vi.mock("./inspector/appInspector", () => ({
  appInspector: { configure: () => {} },
}));
vi.mock("@linky-fit/linky-core/state/session/evolu", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linky-core/state/session/evolu")>()),
  openSessionEvolu: async () => void (phone.opened += 1),
}));

const idOf = (b: number) => {
  const sk = NostrSecretKey.make(createSecretKey(b));
  const pk = derivePubkey(sk);
  return { nsec: encodeNsec(sk), npub: encodeNpub(pk), pk };
};
const OLD = idOf(1);
const NEW = idOf(2);
const pendingSwitch = (from: string, to: string) =>
  JSON.stringify({
    from: { nsec: from, attached: null, source: "derived", switchedAt: null },
    to: {
      nsec: to,
      attached: null,
      source: "custom",
      switchedAt: "1700000000",
    },
  });

beforeEach(() => {
  phone.storeWorks = false;
  phone.removed = [];
  phone.opened = 0;
  phone.signOutPending = false;
  phone.beaconStops = true;
  phone.forgetSystemLinks.mockClear();
  phone.stopNativeBeacon.mockClear();
  device.items.clear();
});

describe("boot", () => {
  it.each([
    [
      "unreadable pending switch",
      "nsec1old",
      "{}",
      true,
      false,
      true,
      "identity switch pending: keychain locked",
    ],
    [
      "undoing fails",
      "nsec1old",
      pendingSwitch("nsec1old", "nsec1new"),
      false,
      false,
      true,
      "identity switch pending: a store refused to settle it",
    ],
    [
      "finishing fails",
      "nsec1new",
      pendingSwitch("nsec1old", "nsec1new"),
      false,
      false,
      true,
      "identity switch pending: a store refused to settle it",
    ],
    [
      "beacon refuses stop",
      NEW.nsec,
      pendingSwitch(OLD.nsec, NEW.nsec),
      false,
      true,
      false,
      "identity switch pending: the beacon did not stop",
    ],
  ])(
    "reports SecretsUnavailable when %s and keeps the switch",
    async (
      _,
      activeNsec,
      record,
      unreadable,
      storeWorks,
      beaconStops,
      cause,
    ) => {
      phone.storeWorks = storeWorks;
      phone.beaconStops = beaconStops;
      phone.unreadable = unreadable
        ? new Set([IDENTITY_SWITCH_PENDING_STORAGE_KEY])
        : new Set();
      phone.secrets = new Map([
        [NOSTR_NSEC_STORAGE_KEY, activeNsec],
        [IDENTITY_SWITCH_PENDING_STORAGE_KEY, record],
      ]);
      const booted = await boot();
      expect(booted?.session).toEqual({ _tag: "SecretsUnavailable", cause });
      expect(phone.opened).toBe(0);
      expect(phone.removed).toEqual([]);
      expect(phone.secrets.get(IDENTITY_SWITCH_PENDING_STORAGE_KEY)).toBe(
        record,
      );
    },
  );

  it("forgets another identity's cached beacon keys and keeps its own", async () => {
    phone.unreadable = new Set();
    phone.secrets = new Map([[NOSTR_NSEC_STORAGE_KEY, NEW.nsec]]);
    device.items.set(
      BEACON_KEYS_STORAGE_KEY,
      JSON.stringify({ owner: OLD.pk, keys: {} }),
    );
    await boot();
    expect(device.items.has(BEACON_KEYS_STORAGE_KEY)).toBe(false);
    device.items.set(
      BEACON_KEYS_STORAGE_KEY,
      JSON.stringify({ owner: NEW.pk, keys: {} }),
    );
    await boot();
    expect(device.items.has(BEACON_KEYS_STORAGE_KEY)).toBe(true);
  });
});
