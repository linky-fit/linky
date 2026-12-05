import { encodeNsec, NostrSecretKey } from "@linky-fit/linkstr";
import {
  SecretsNotSaved,
  type SecretStore,
} from "@linky-fit/linky-core/platform/identitySecrets";
import type {
  KeyValuePort,
  SecretRead,
} from "@linky-fit/linky-core/platform/ports";
import { memoryKv } from "@linky-fit/linky-core/testing/appRegistry";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import {
  NOSTR_ATTACHED_NSEC_STORAGE_KEY,
  NOSTR_IDENTITY_SOURCE_STORAGE_KEY,
  NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY,
  NOSTR_NSEC_STORAGE_KEY,
} from "@linky-fit/linky-core/utils/constants";
import { describe, expect, it } from "vitest";
import {
  IDENTITY_SWITCH_PENDING_STORAGE_KEY,
  resolvePendingIdentitySwitch,
  switchStoredIdentity,
  syncPendingIdentitySwitch,
  type StoredIdentitySwitch,
  type SyncedIdentityWrite,
} from "./storedIdentitySwitch";

const nsecOf = (lastByte: number) =>
  encodeNsec(NostrSecretKey.make(createSecretKey(lastByte)));
const DERIVED = nsecOf(1);
const CUSTOM = nsecOf(2);
const OLD_CUSTOM = nsecOf(3);

type Failure = "refuse" | "drop" | "throw";

/**
 * A secure store over a map that fails the next write of a key as told:
 * refuse (throws, keeps the old value), drop (claims success, keeps the old
 * value) or throw (loses the item). Reads of an `unreadable` key fail as the
 * secrets port reports them: unavailable, and null through the store.
 */
const fakeStore = (items: Map<string, string>) => {
  const failures = new Map<string, Failure>();
  const unreadable = new Set<string>();
  const read = async (key: string): Promise<SecretRead> => {
    if (unreadable.has(key))
      return { _tag: "Unavailable", cause: "keychain locked" };
    const value = items.get(key);
    return value === undefined ? { _tag: "Missing" } : { _tag: "Found", value };
  };
  const store: SecretStore = {
    read: async (key) => {
      const stored = await read(key);
      return stored._tag === "Found" ? stored.value : null;
    },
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
  return { failures, unreadable, read, store };
};

/** A device on the derived identity with an older custom one attached, its synced row naming the derived one. */
const derivedDevice = () => {
  const items = new Map([
    [NOSTR_NSEC_STORAGE_KEY, DERIVED],
    [NOSTR_ATTACHED_NSEC_STORAGE_KEY, OLD_CUSTOM],
  ]);
  const local = memoryKv({ [NOSTR_IDENTITY_SOURCE_STORAGE_KEY]: "derived" });
  const synced: { row: Omit<SyncedIdentityWrite, "npub"> } = {
    row: { nsec: DERIVED, source: "derived", switchedAtSec: null },
  };
  const sync = async ({ nsec, source, switchedAtSec }: SyncedIdentityWrite) => {
    synced.row = { nsec, source, switchedAtSec };
    return true;
  };
  return {
    ...fakeStore(items),
    items,
    kv: local.kv,
    kvItems: local.items,
    synced,
    sync,
  };
};
type Device = ReturnType<typeof derivedDevice>;

const toCustom: StoredIdentitySwitch = {
  nsec: CUSTOM,
  source: "custom",
  switchedAtSec: 1_700_000_000,
  attach: CUSTOM,
};

/** What boot reads back as the device's identity, and what the user's other devices see. */
const identityOf = (device: Device) => ({
  nsec: device.items.get(NOSTR_NSEC_STORAGE_KEY),
  attached: device.items.get(NOSTR_ATTACHED_NSEC_STORAGE_KEY),
  source: device.kvItems.get(NOSTR_IDENTITY_SOURCE_STORAGE_KEY),
  switchedAt: device.kvItems.get(NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY),
  synced: device.synced.row,
  pending: device.items.has(IDENTITY_SWITCH_PENDING_STORAGE_KEY),
});

const OLD = {
  nsec: DERIVED,
  attached: OLD_CUSTOM,
  source: "derived",
  switchedAt: undefined,
  synced: { nsec: DERIVED, source: "derived", switchedAtSec: null },
  pending: false,
};

const NEW = {
  nsec: CUSTOM,
  attached: CUSTOM,
  source: "custom",
  switchedAt: "1700000000",
  synced: { nsec: CUSTOM, source: "custom", switchedAtSec: 1_700_000_000 },
  pending: false,
};

class Killed extends Error {}

/**
 * The device's store, storage and synced row as one run of the app sees them:
 * the `killAfter`th write lands and the app dies there, so nothing after it
 * runs, the in-memory undo included.
 */
const runUntilKilled = (device: Device, killAfter: number) => {
  let writes = 0;
  let dead = false;
  const write = <A>(run: () => A): A => {
    if (dead) throw new Killed();
    const result = run();
    writes += 1;
    if (writes === killAfter) {
      dead = true;
      throw new Killed();
    }
    return result;
  };
  const alive = <A>(run: () => A): A => {
    if (dead) throw new Killed();
    return run();
  };
  const store: SecretStore = {
    read: (key) => alive(() => device.store.read(key)),
    writeSet: async (entries) => {
      await alive(() => device.store.writeSet(entries));
      write(() => undefined);
    },
    remove: async (key) => {
      await alive(() => device.store.remove(key));
      write(() => undefined);
    },
  };
  const kv: KeyValuePort = {
    ...device.kv,
    getItem: (key) => alive(() => device.kv.getItem(key)),
    removeItem: (key) => write(() => device.kv.removeItem(key)),
    setItem: (key, value) => write(() => device.kv.setItem(key, value)),
    trySetItem: (key, value) => write(() => device.kv.trySetItem(key, value)),
  };
  const sync = async (identity: SyncedIdentityWrite) => {
    const synced = await alive(() => device.sync(identity));
    return write(() => synced);
  };
  return { read: device.read, store, kv, sync, writes: () => writes };
};

/** The next start: boot settles the switch, then writes the synced row once the database is open. */
const nextStart = async (device: Device, beaconStops = true) => {
  const resolved = await resolvePendingIdentitySwitch(
    device.read,
    device.store,
    device.kv,
    () => Promise.resolve(beaconStops),
  );
  if (resolved._tag === "Finished")
    await syncPendingIdentitySwitch(
      device.store,
      resolved.identity,
      device.sync,
    );
  return resolved;
};

/** A device the app was killed on right after the switch wrote its `killAfter`th item. */
const killedDuringSwitch = async (killAfter: number) => {
  const device = derivedDevice();
  const run = runUntilKilled(device, killAfter);
  await expect(
    switchStoredIdentity(run.store, run.kv, toCustom, run.sync),
  ).rejects.toBeInstanceOf(Error);
  return device;
};

/** Killed after the record, the attached key and both markers, the nsec not yet written. */
const BEFORE_NSEC = 4;

describe("switchStoredIdentity", () => {
  it("switches to a custom identity, keeps it attached and mirrors it", async () => {
    const device = derivedDevice();
    await switchStoredIdentity(device.store, device.kv, toCustom, device.sync);
    expect(identityOf(device)).toEqual(NEW);
  });

  it("switches back to the derived identity, keeping the custom one attached", async () => {
    const device = derivedDevice();
    await switchStoredIdentity(device.store, device.kv, toCustom, device.sync);
    await switchStoredIdentity(
      device.store,
      device.kv,
      { nsec: DERIVED, source: "derived", switchedAtSec: null, attach: CUSTOM },
      device.sync,
    );
    expect(identityOf(device)).toEqual({ ...OLD, attached: CUSTOM });
  });

  it.each<[string, Failure]>([
    [IDENTITY_SWITCH_PENDING_STORAGE_KEY, "refuse"],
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
        switchStoredIdentity(device.store, device.kv, toCustom, device.sync),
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
      switchStoredIdentity(device.store, kv, toCustom, device.sync),
    ).rejects.toBeInstanceOf(SecretsNotSaved);
    expect(identityOf(device)).toEqual(OLD);
  });

  it("refuses on a device that holds no identity", async () => {
    const device = derivedDevice();
    device.items.clear();
    await expect(
      switchStoredIdentity(device.store, device.kv, toCustom, device.sync),
    ).rejects.toBeInstanceOf(SecretsNotSaved);
    expect(device.items.size).toBe(0);
  });

  it("keeps the switch for the next start to mirror when the synced row is not written", async () => {
    const device = derivedDevice();
    await switchStoredIdentity(
      device.store,
      device.kv,
      toCustom,
      async () => false,
    );
    expect(identityOf(device)).toEqual({
      ...NEW,
      synced: OLD.synced,
      pending: true,
    });
    await nextStart(device);
    expect(identityOf(device)).toEqual(NEW);
  });

  it("ends the next start on one identity, whole, wherever the app was killed during the switch", async () => {
    const counted = runUntilKilled(derivedDevice(), Number.POSITIVE_INFINITY);
    await switchStoredIdentity(
      counted.store,
      counted.kv,
      toCustom,
      counted.sync,
    );
    const writes = counted.writes();
    expect(writes).toBeGreaterThanOrEqual(6);

    const endedOn: Array<"old" | "new"> = [];
    for (let killAfter = 1; killAfter <= writes; killAfter += 1) {
      const device = await killedDuringSwitch(killAfter);
      await nextStart(device);
      const after = identityOf(device);
      expect([OLD, NEW]).toContainEqual(after);
      endedOn.push(after.nsec === CUSTOM ? "new" : "old");
    }
    // Undone until the nsec is stored, finished from then on.
    expect(endedOn.indexOf("new")).toBeGreaterThan(0);
    expect(endedOn.slice(endedOn.indexOf("new"))).not.toContain("old");
  });

  it.each([BEFORE_NSEC, BEFORE_NSEC + 1])(
    "settles nothing while the beacon does not confirm it stopped, killed after write %i",
    async (killAfter) => {
      const device = await killedDuringSwitch(killAfter);
      const before = identityOf(device);
      expect(await nextStart(device, false)).toEqual({
        _tag: "Unavailable",
        cause: "the beacon did not stop",
      });
      expect(identityOf(device)).toEqual(before);
    },
  );

  it("drops a switch record it cannot read, and leaves the identity alone", async () => {
    const device = derivedDevice();
    device.items.set(IDENTITY_SWITCH_PENDING_STORAGE_KEY, "{not json");
    await nextStart(device);
    expect(identityOf(device)).toEqual(OLD);
  });

  it.each([
    ["the switch record", IDENTITY_SWITCH_PENDING_STORAGE_KEY],
    ["the active nsec", NOSTR_NSEC_STORAGE_KEY],
  ])(
    "settles nothing while %s cannot be read, and settles the switch once it can",
    async (_, key) => {
      for (const killAfter of [BEFORE_NSEC, BEFORE_NSEC + 1]) {
        const device = await killedDuringSwitch(killAfter);
        const left = identityOf(device);
        expect(left.pending).toBe(true);

        device.unreadable.add(key);
        expect(await nextStart(device)).toEqual({
          _tag: "Unavailable",
          cause: "keychain locked",
        });
        expect(identityOf(device)).toEqual(left);

        device.unreadable.clear();
        await nextStart(device);
        expect(identityOf(device)).toEqual(
          killAfter === BEFORE_NSEC ? OLD : NEW,
        );
      }
    },
  );

  it.each([
    ["another identity", OLD_CUSTOM],
    ["no identity", null],
  ])(
    "only forgets a switch record while the device runs on %s",
    async (_, nsec) => {
      const device = await killedDuringSwitch(BEFORE_NSEC);
      if (nsec === null) device.items.delete(NOSTR_NSEC_STORAGE_KEY);
      else device.items.set(NOSTR_NSEC_STORAGE_KEY, nsec);
      const left = identityOf(device);

      expect(await nextStart(device)).toEqual({ _tag: "Settled" });
      expect(identityOf(device)).toEqual({ ...left, pending: false });
    },
  );
});
