import {
  SecretsNotSaved,
  type SecretStore,
} from "@linky-fit/linky-core/platform/identitySecrets";
import { memoryKv } from "@linky-fit/linky-core/testing/appRegistry";
import {
  NOSTR_ATTACHED_NSEC_STORAGE_KEY,
  NOSTR_IDENTITY_SOURCE_STORAGE_KEY,
  NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY,
  NOSTR_NSEC_STORAGE_KEY,
} from "@linky-fit/linky-core/utils/constants";
import { describe, expect, it } from "vitest";
import { switchStoredIdentity } from "./storedIdentitySwitch";

const DERIVED = "nsec1derived";
const CUSTOM = "nsec1custom";
const OLD_CUSTOM = "nsec1oldcustom";

type Failure = "refuse" | "drop" | "throw";

/** A secure store over a map that fails the next write of a key as told: refuse (throws, keeps the old value), drop (claims success, keeps the old value) or throw (loses the item). */
const fakeStore = (initial: Record<string, string>) => {
  const items = new Map(Object.entries(initial));
  const failures = new Map<string, Failure>();
  const store: SecretStore = {
    read: async (key) => items.get(key) ?? null,
    writeSet: async (entries) => {
      for (const [key, value] of Object.entries(entries)) {
        const failure = failures.get(key);
        failures.delete(key);
        if (failure === "refuse") throw new SecretsNotSaved([key]);
        if (failure === "throw") {
          items.delete(key);
          throw new Error("secure store crashed");
        }
        if (failure !== "drop") items.set(key, value);
      }
    },
    remove: async (key) => void items.delete(key),
  };
  return { items, failures, store };
};

const derivedDevice = () => {
  const secrets = fakeStore({
    [NOSTR_NSEC_STORAGE_KEY]: DERIVED,
    [NOSTR_ATTACHED_NSEC_STORAGE_KEY]: OLD_CUSTOM,
  });
  const local = memoryKv({ [NOSTR_IDENTITY_SOURCE_STORAGE_KEY]: "derived" });
  return { ...secrets, kv: local.kv, kvItems: local.items };
};

const toCustom = {
  nsec: CUSTOM,
  source: "custom",
  switchedAtSec: 1_700_000_000,
  attach: CUSTOM,
} as const;

/** What boot reads back as the device's identity. */
const identityOf = (device: ReturnType<typeof derivedDevice>) => ({
  nsec: device.items.get(NOSTR_NSEC_STORAGE_KEY),
  attached: device.items.get(NOSTR_ATTACHED_NSEC_STORAGE_KEY),
  source: device.kvItems.get(NOSTR_IDENTITY_SOURCE_STORAGE_KEY),
  switchedAt: device.kvItems.get(NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY),
});

const OLD = {
  nsec: DERIVED,
  attached: OLD_CUSTOM,
  source: "derived",
  switchedAt: undefined,
};

describe("switchStoredIdentity", () => {
  it("switches to a custom identity and keeps it attached", async () => {
    const device = derivedDevice();
    await switchStoredIdentity(device.store, device.kv, toCustom);
    expect(identityOf(device)).toEqual({
      nsec: CUSTOM,
      attached: CUSTOM,
      source: "custom",
      switchedAt: "1700000000",
    });
  });

  it("switches back to the derived identity, keeping the custom one attached", async () => {
    const device = derivedDevice();
    await switchStoredIdentity(device.store, device.kv, toCustom);
    await switchStoredIdentity(device.store, device.kv, {
      nsec: DERIVED,
      source: "derived",
      switchedAtSec: null,
      attach: CUSTOM,
    });
    expect(identityOf(device)).toEqual({
      nsec: DERIVED,
      attached: CUSTOM,
      source: "derived",
      switchedAt: undefined,
    });
  });

  it.each<[string, Failure]>([
    [NOSTR_ATTACHED_NSEC_STORAGE_KEY, "refuse"],
    [NOSTR_ATTACHED_NSEC_STORAGE_KEY, "drop"],
    [NOSTR_ATTACHED_NSEC_STORAGE_KEY, "throw"],
    [NOSTR_NSEC_STORAGE_KEY, "refuse"],
    [NOSTR_NSEC_STORAGE_KEY, "drop"],
    [NOSTR_NSEC_STORAGE_KEY, "throw"],
  ])(
    "keeps the old identity whole when the %s write fails (%s)",
    async (key, failure) => {
      const device = derivedDevice();
      device.failures.set(key, failure);
      await expect(
        switchStoredIdentity(device.store, device.kv, toCustom),
      ).rejects.toBeInstanceOf(SecretsNotSaved);
      // A crashed write loses the item; the switch writes the old value back.
      expect(identityOf(device)).toEqual(OLD);
    },
  );

  it.each([
    NOSTR_IDENTITY_SOURCE_STORAGE_KEY,
    NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY,
  ])("keeps the old identity whole when storage refuses %s", async (key) => {
    const device = derivedDevice();
    const trySetItem = device.kv.trySetItem;
    const kv = {
      ...device.kv,
      trySetItem: (item: string, value: string) =>
        item !== key && trySetItem(item, value),
    };
    await expect(
      switchStoredIdentity(device.store, kv, toCustom),
    ).rejects.toBeInstanceOf(SecretsNotSaved);
    expect(identityOf(device)).toEqual(OLD);
  });

  it("refuses on a device that holds no identity", async () => {
    const device = derivedDevice();
    device.items.clear();
    await expect(
      switchStoredIdentity(device.store, device.kv, toCustom),
    ).rejects.toBeInstanceOf(SecretsNotSaved);
    expect(device.items.size).toBe(0);
  });
});
