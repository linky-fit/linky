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
import { contactRowsResultAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { BEACON_KEYS_STORAGE_KEY } from "@linky-fit/linky-core/lib/beaconKeys";
import { INITIAL_MNEMONIC_STORAGE_KEY } from "@linky-fit/linky-core/lib/mnemonic";
import { NOSTR_NSEC_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { markAwaitingFirstHydration } from "@linky-fit/linksync/evolu";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  currentNsecAtom,
  currentNpubAtom,
  externalSignerAtom,
} from "@linky-fit/linky-core/state/session/session";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  blockPubkey,
  readBlockList,
} from "@linky-fit/linky-core/lib/blockList";
import { saveSigner } from "./platform/nip55";
import { boot } from "./boot";
import { IDENTITY_SWITCH_PENDING_STORAGE_KEY } from "./settings/identity/storedIdentitySwitch";

/** The phone's secure store: what the keychain reads; unless `storeWorks`, the switch's store reads nothing and refuses every write. */
const phone = vi.hoisted(() => ({
  secrets: new Map<string, string>(),
  storeWorks: false,
  request: vi.fn(async () => null),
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

vi.mock("./platform/nip55Port", () => ({
  modulePort: { request: phone.request },
  get signerStorage() {
    return device.kv;
  },
}));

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
  phone.request.mockClear();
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
const MNEMONIC =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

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
  it("keeps the external identity when the signer is missing until explicit disconnect", async () => {
    phone.unreadable = new Set();
    phone.secrets = new Map([[NOSTR_NSEC_STORAGE_KEY, OLD.nsec]]);
    const local = derivePubkey(NostrSecretKey.make(createSecretKey(1)));
    blockPubkey(device.kv, local);
    const pubkey = derivePubkey(NostrSecretKey.make(createSecretKey(2)));
    saveSigner(local, {
      pubkey,
      packageName: "test.signer",
      certificate: "test",
    });
    const signed = await boot();
    expect(signed?.registry.get(currentNpubAtom)).toBe(NEW.npub);
    expect(signed?.registry.get(currentNsecAtom)).toBeNull();
    const signer = signed!.registry.get(externalSignerAtom);
    await expect(signer!.encrypt(local, "private")).rejects.toThrow();
    expect(phone.request.mock.calls).toEqual([
      ["test.signer", "test", "NIP44_ENCRYPT", "private", local, pubkey],
    ]);
    const scoped = signed!.registry.get(platformAtom).kv;
    expect(readBlockList(scoped)).toEqual([]);
    blockPubkey(scoped, derivePubkey(NostrSecretKey.make(createSecretKey(3))));
    saveSigner(local, null);
    const disconnected = await boot();
    expect(readBlockList(disconnected!.registry.get(platformAtom).kv)).toEqual([
      local,
    ]);
    expect(disconnected?.registry.get(currentNpubAtom)).toBe(OLD.npub);
    expect(disconnected?.registry.get(currentNsecAtom)).toBe(OLD.nsec);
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

  it.each([true, false])(
    "reads the contacts before the first screen when the account still has to arrive: %s",
    async (awaitingHydration) => {
      phone.secrets = new Map([
        [NOSTR_NSEC_STORAGE_KEY, NEW.nsec],
        [INITIAL_MNEMONIC_STORAGE_KEY, MNEMONIC],
      ]);
      if (awaitingHydration) markAwaitingFirstHydration(device.kv, MNEMONIC);

      const booted = await boot();

      expect(booted?.awaitingHydration).toBe(awaitingHydration);
      expect(booted?.registry.getNodes().has(contactRowsResultAtom)).toBe(
        awaitingHydration,
      );
    },
  );
});
