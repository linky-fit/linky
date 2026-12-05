import {
  derivePubkey,
  encodeNpub,
  encodeNsec,
  NostrSecretKey,
} from "@linky-fit/linkstr";
import type { SecretRead } from "@linky-fit/linky-core/platform/ports";
import {
  memoryKv,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { BEACON_KEYS_STORAGE_KEY } from "@linky-fit/linky-core/lib/beaconKeys";
import { NOSTR_NSEC_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { boot } from "./boot";
import { FORGET_CACHED_LINK_STORAGE_KEY } from "./links/forgetInboundLinks";
import { IDENTITY_SWITCH_PENDING_STORAGE_KEY } from "./settings/identity/storedIdentitySwitch";

/** The phone's secure store: what the keychain reads; unless `storeWorks`, the switch's store reads nothing and refuses every write. */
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

/** The device storage every start of a test reads. */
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
    read: async (key: string) =>
      phone.storeWorks ? (phone.secrets.get(key) ?? null) : null,
    writeSet: async (entries: Readonly<Record<string, string>>) => {
      if (!phone.storeWorks) throw new Error("keychain refused the write");
      for (const [key, value] of Object.entries(entries))
        phone.secrets.set(key, value);
    },
    remove: async (key: string) => {
      phone.removed.push(key);
      if (phone.storeWorks) phone.secrets.delete(key);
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

// The phone's boot, which has no HTML shell, storage probe or other tabs.
vi.mock("./platform/bootGuard", () => import("./platform/bootGuard.native"));

vi.mock("./settings/identity/pendingIdentitySync", () => ({
  syncFinishedIdentitySwitch: () => {},
}));

vi.mock("./inspector/appInspector", () => ({
  appInspector: { configure: () => {} },
}));

vi.mock(
  "@linky-fit/linky-core/state/session/evolu",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/state/session/evolu")
    >()),
    openSessionEvolu: async () => void (phone.opened += 1),
  }),
);

beforeEach(() => {
  phone.storeWorks = false;
  phone.removed = [];
  phone.opened = 0;
  phone.signOutPending = false;
  phone.forgetSystemLinks.mockClear();
  phone.stopNativeBeacon.mockClear();
  phone.beaconStops = true;
  device.items.clear();
});

const identity = (lastByte: number) => {
  const secretKey = NostrSecretKey.make(createSecretKey(lastByte));
  return {
    nsec: encodeNsec(secretKey),
    npub: encodeNpub(derivePubkey(secretKey)),
  };
};
const OLD = identity(1);
const NEW = identity(2);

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

describe("boot", () => {
  it("shows the secure store as unavailable while it cannot read a pending switch, and keeps the switch", async () => {
    phone.secrets = new Map([
      [NOSTR_NSEC_STORAGE_KEY, "nsec1old"],
      [IDENTITY_SWITCH_PENDING_STORAGE_KEY, "{}"],
    ]);
    phone.unreadable = new Set([IDENTITY_SWITCH_PENDING_STORAGE_KEY]);

    const booted = await boot();

    expect(booted?.session).toEqual({
      _tag: "SecretsUnavailable",
      cause: "identity switch pending: keychain locked",
    });
    expect(phone.opened).toBe(0);
    expect(phone.removed).toEqual([]);
  });

  it.each([
    ["undoing", "nsec1old"],
    ["finishing", "nsec1new"],
  ])(
    "shows the secure store as unavailable when %s a pending switch fails, and keeps the switch",
    async (_, activeNsec) => {
      phone.secrets = new Map([
        [NOSTR_NSEC_STORAGE_KEY, activeNsec],
        [
          IDENTITY_SWITCH_PENDING_STORAGE_KEY,
          pendingSwitch("nsec1old", "nsec1new"),
        ],
      ]);
      phone.unreadable = new Set();

      const booted = await boot();

      expect(booted?.session).toEqual({
        _tag: "SecretsUnavailable",
        cause: "identity switch pending: a store refused to settle it",
      });
      expect(phone.opened).toBe(0);
      expect(phone.removed).toEqual([]);
    },
  );

  it.each([
    ["an identity switch recorded it", false],
    ["a sign-out is pending", true],
  ])(
    "discards the link the system cached before this start when %s, once",
    async (_, signOutPending) => {
      phone.secrets = signOutPending
        ? new Map()
        : new Map([[NOSTR_NSEC_STORAGE_KEY, NEW.nsec]]);
      phone.signOutPending = signOutPending;
      if (!signOutPending)
        device.items.set(FORGET_CACHED_LINK_STORAGE_KEY, NEW.npub);

      await boot();
      phone.signOutPending = false;
      await boot();

      expect(phone.forgetSystemLinks).toHaveBeenCalledOnce();
      expect(device.items.has(FORGET_CACHED_LINK_STORAGE_KEY)).toBe(false);
    },
  );

  it("stops a beacon an earlier start left running when it starts signed out, and only then", async () => {
    phone.secrets = new Map();
    await boot();
    expect(phone.stopNativeBeacon).toHaveBeenCalledOnce();

    phone.secrets = new Map([[NOSTR_NSEC_STORAGE_KEY, NEW.nsec]]);
    await boot();
    expect(phone.stopNativeBeacon).toHaveBeenCalledOnce();
  });

  it("settles no pending switch while the beacon does not confirm it stopped", async () => {
    phone.storeWorks = true;
    phone.unreadable = new Set();
    phone.beaconStops = false;
    const record = pendingSwitch(OLD.nsec, NEW.nsec);
    phone.secrets = new Map([
      [NOSTR_NSEC_STORAGE_KEY, NEW.nsec],
      [IDENTITY_SWITCH_PENDING_STORAGE_KEY, record],
    ]);

    const booted = await boot();

    expect(booted?.session).toEqual({
      _tag: "SecretsUnavailable",
      cause: "identity switch pending: the beacon did not stop",
    });
    expect(phone.secrets.get(IDENTITY_SWITCH_PENDING_STORAGE_KEY)).toBe(record);
    expect(phone.opened).toBe(0);
  });

  it("forgets beacon keys another identity cached before the restart, and keeps its own", async () => {
    const pubkeyOf = (npub: string) =>
      derivePubkey(
        NostrSecretKey.make(createSecretKey(npub === OLD.npub ? 1 : 2)),
      );
    const cache = (owner: string) => JSON.stringify({ owner, keys: {} });
    phone.secrets = new Map([[NOSTR_NSEC_STORAGE_KEY, NEW.nsec]]);

    device.items.set(BEACON_KEYS_STORAGE_KEY, cache(pubkeyOf(OLD.npub)));
    await boot();
    expect(device.items.has(BEACON_KEYS_STORAGE_KEY)).toBe(false);

    device.items.set(BEACON_KEYS_STORAGE_KEY, cache(pubkeyOf(NEW.npub)));
    await boot();
    expect(device.items.has(BEACON_KEYS_STORAGE_KEY)).toBe(true);
  });

  it("keeps the system's link at a start nothing asked to discard it", async () => {
    phone.secrets = new Map();
    await boot();
    expect(phone.forgetSystemLinks).not.toHaveBeenCalled();
  });

  it.each([
    ["undone, the device on the old identity", OLD, false],
    ["finished, the device on the new identity", NEW, true],
  ])(
    "settles the record of the cached link with a switch an earlier start left %s",
    async (_, active, discarded) => {
      phone.storeWorks = true;
      phone.unreadable = new Set();
      phone.secrets = new Map([
        [NOSTR_NSEC_STORAGE_KEY, active.nsec],
        [
          IDENTITY_SWITCH_PENDING_STORAGE_KEY,
          pendingSwitch(OLD.nsec, NEW.nsec),
        ],
      ]);
      device.items.set(FORGET_CACHED_LINK_STORAGE_KEY, NEW.npub);

      const booted = await boot();
      await boot();

      expect(booted?.session._tag).toBe("SignedIn");
      expect(phone.forgetSystemLinks).toHaveBeenCalledTimes(discarded ? 1 : 0);
      expect(device.items.has(FORGET_CACHED_LINK_STORAGE_KEY)).toBe(false);
    },
  );

  it("keeps the record while the secure store cannot say which identity the device runs on", async () => {
    phone.secrets = new Map([[NOSTR_NSEC_STORAGE_KEY, NEW.nsec]]);
    phone.unreadable = new Set([NOSTR_NSEC_STORAGE_KEY]);
    device.items.set(FORGET_CACHED_LINK_STORAGE_KEY, NEW.npub);

    await boot();

    expect(phone.forgetSystemLinks).not.toHaveBeenCalled();
    expect(device.items.get(FORGET_CACHED_LINK_STORAGE_KEY)).toBe(NEW.npub);
  });
});
