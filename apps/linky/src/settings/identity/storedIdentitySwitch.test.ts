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
import * as K from "@linky-fit/linky-core/utils/constants";
import { describe, expect, it } from "vitest";
import * as SW from "./storedIdentitySwitch";

const nsecOf = (b: number) =>
  encodeNsec(NostrSecretKey.make(createSecretKey(b)));
const DERIVED = nsecOf(1);
const CUSTOM = nsecOf(2);
const OLD_CUSTOM = nsecOf(3);
const BEFORE_NSEC = 4;
const PEND = SW.IDENTITY_SWITCH_PENDING_STORAGE_KEY;
type Failure = "refuse" | "drop" | "throw";

const derivedDevice = () => {
  const items = new Map([
    [K.NOSTR_NSEC_STORAGE_KEY, DERIVED],
    [K.NOSTR_ATTACHED_NSEC_STORAGE_KEY, OLD_CUSTOM],
  ]);
  const failures = new Map<string, Failure>();
  const unreadable = new Set<string>();
  const local = memoryKv({ [K.NOSTR_IDENTITY_SOURCE_STORAGE_KEY]: "derived" });
  const synced: { row: Omit<SW.SyncedIdentityWrite, "npub"> } = {
    row: { nsec: DERIVED, source: "derived", switchedAtSec: null },
  };
  const read = async (key: string): Promise<SecretRead> => {
    if (unreadable.has(key))
      return { _tag: "Unavailable", cause: "keychain locked" };
    const value = items.get(key);
    return value === undefined ? { _tag: "Missing" } : { _tag: "Found", value };
  };
  const store: SecretStore = {
    read: async (k) => {
      const s = await read(k);
      return s._tag === "Found" ? s.value : null;
    },
    writeSet: async (entries) => {
      for (const [k, v] of Object.entries(entries)) {
        const fail = failures.get(k);
        failures.delete(k);
        if (fail === "refuse") throw new SecretsNotSaved([k]);
        if (fail === "throw") {
          items.delete(k);
          throw new Error("secure store crashed");
        }
        if (fail !== "drop") items.set(k, v);
      }
    },
    remove: async (k) => void items.delete(k),
  };
  const sync = async ({
    nsec,
    source,
    switchedAtSec,
  }: SW.SyncedIdentityWrite) => {
    synced.row = { nsec, source, switchedAtSec };
    return true;
  };
  return {
    items,
    failures,
    unreadable,
    read,
    store,
    kv: local.kv,
    kvItems: local.items,
    synced,
    sync,
  };
};
type Device = ReturnType<typeof derivedDevice>;

const toCustom: SW.StoredIdentitySwitch = {
  nsec: CUSTOM,
  source: "custom",
  switchedAtSec: 1_700_000_000,
  attach: CUSTOM,
};
const sw = (d: Device, kv = d.kv, sync = d.sync) =>
  SW.switchStoredIdentity(d.store, kv, toCustom, sync);
const idOf = (d: Device) => ({
  nsec: d.items.get(K.NOSTR_NSEC_STORAGE_KEY),
  attached: d.items.get(K.NOSTR_ATTACHED_NSEC_STORAGE_KEY),
  source: d.kvItems.get(K.NOSTR_IDENTITY_SOURCE_STORAGE_KEY),
  switchedAt: d.kvItems.get(K.NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY),
  synced: d.synced.row,
  pending: d.items.has(PEND),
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
const runUntilKilled = (d: Device, killAfter: number) => {
  let writes = 0;
  let dead = false;
  const alive = <A>(fn: () => A): A => {
    if (dead) throw new Killed();
    return fn();
  };
  const wr = <A>(fn: () => A): A => {
    const r = alive(fn);
    if (++writes === killAfter) {
      dead = true;
      throw new Killed();
    }
    return r;
  };
  const store: SecretStore = {
    read: (k) => alive(() => d.store.read(k)),
    writeSet: async (e) => {
      await alive(() => d.store.writeSet(e));
      wr(() => undefined);
    },
    remove: async (k) => {
      await alive(() => d.store.remove(k));
      wr(() => undefined);
    },
  };
  const kv: KeyValuePort = {
    ...d.kv,
    getItem: (k) => alive(() => d.kv.getItem(k)),
    removeItem: (k) => wr(() => d.kv.removeItem(k)),
    setItem: (k, v) => wr(() => d.kv.setItem(k, v)),
    trySetItem: (k, v) => wr(() => d.kv.trySetItem(k, v)),
  };
  const sync = async (id: SW.SyncedIdentityWrite) => {
    const ok = await alive(() => d.sync(id));
    return wr(() => ok);
  };
  return { store, kv, sync, writes: () => writes };
};

const nextStart = async (d: Device, beaconStops = true) => {
  const res = await SW.resolvePendingIdentitySwitch(d.read, d.store, d.kv, () =>
    Promise.resolve(beaconStops),
  );
  if (res._tag === "Finished")
    await SW.syncPendingIdentitySwitch(d.store, res.identity, d.sync);
  return res;
};
const killed = async (n: number) => {
  const d = derivedDevice();
  const r = runUntilKilled(d, n);
  await expect(
    SW.switchStoredIdentity(r.store, r.kv, toCustom, r.sync),
  ).rejects.toBeInstanceOf(Error);
  return d;
};

describe("switchStoredIdentity", () => {
  it("switches to a custom identity, keeps it attached and mirrors it", async () => {
    const d = derivedDevice();
    await sw(d);
    expect(idOf(d)).toEqual(NEW);
  });

  it.each<Failure>(["refuse", "drop", "throw"])(
    "keeps the old identity whole when the nsec write fails (%s)",
    async (f) => {
      const d = derivedDevice();
      d.failures.set(K.NOSTR_NSEC_STORAGE_KEY, f);
      await expect(sw(d)).rejects.toBeInstanceOf(SecretsNotSaved);
      expect(idOf(d)).toEqual(OLD);
    },
  );

  it("keeps the old identity whole when storage refuses the source record", async () => {
    const d = derivedDevice();
    const kv = {
      ...d.kv,
      trySetItem: (k: string, v: string) =>
        k !== K.NOSTR_IDENTITY_SOURCE_STORAGE_KEY && d.kv.trySetItem(k, v),
    };
    await expect(sw(d, kv)).rejects.toBeInstanceOf(SecretsNotSaved);
    expect(idOf(d)).toEqual(OLD);
  });

  it("refuses on a device that holds no identity", async () => {
    const d = derivedDevice();
    d.items.clear();
    await expect(sw(d)).rejects.toBeInstanceOf(SecretsNotSaved);
    expect(d.items.size).toBe(0);
  });

  it("keeps the switch for the next start to mirror when the synced row is not written", async () => {
    const d = derivedDevice();
    await sw(d, d.kv, async () => false);
    expect(idOf(d)).toEqual({ ...NEW, synced: OLD.synced, pending: true });
    await nextStart(d);
    expect(idOf(d)).toEqual(NEW);
  });

  it("ends the next start on one identity, whole, wherever the app was killed during the switch", async () => {
    const c = runUntilKilled(derivedDevice(), Number.POSITIVE_INFINITY);
    await SW.switchStoredIdentity(c.store, c.kv, toCustom, c.sync);
    expect(c.writes()).toBeGreaterThanOrEqual(6);
    const endedOn: Array<"old" | "new"> = [];
    for (let i = 1; i <= c.writes(); i += 1) {
      const d = await killed(i);
      await nextStart(d);
      const after = idOf(d);
      expect([OLD, NEW]).toContainEqual(after);
      endedOn.push(after.nsec === CUSTOM ? "new" : "old");
    }
    expect(endedOn.indexOf("new")).toBeGreaterThan(0);
    expect(endedOn.slice(endedOn.indexOf("new"))).not.toContain("old");
  });

  it("settles nothing while the beacon does not confirm it stopped", async () => {
    const d = await killed(BEFORE_NSEC);
    const before = idOf(d);
    expect(await nextStart(d, false)).toEqual({
      _tag: "Unavailable",
      cause: "the beacon did not stop",
    });
    expect(idOf(d)).toEqual(before);
  });

  it("drops a switch record it cannot read, and leaves the identity alone", async () => {
    const d = derivedDevice();
    d.items.set(PEND, "{not json");
    await nextStart(d);
    expect(idOf(d)).toEqual(OLD);
  });

  it.each([
    ["the switch record", PEND],
    ["the active nsec", K.NOSTR_NSEC_STORAGE_KEY],
  ])(
    "settles nothing while %s cannot be read, and settles the switch once it can",
    async (_, key) => {
      for (const n of [BEFORE_NSEC, BEFORE_NSEC + 1]) {
        const d = await killed(n);
        const left = idOf(d);
        expect(left.pending).toBe(true);
        d.unreadable.add(key);
        expect(await nextStart(d)).toEqual({
          _tag: "Unavailable",
          cause: "keychain locked",
        });
        expect(idOf(d)).toEqual(left);
        d.unreadable.clear();
        await nextStart(d);
        expect(idOf(d)).toEqual(n === BEFORE_NSEC ? OLD : NEW);
      }
    },
  );

  it.each([
    ["another identity", OLD_CUSTOM],
    ["no identity", null],
  ])(
    "only forgets a switch record while the device runs on %s",
    async (_, nsec) => {
      const d = await killed(BEFORE_NSEC);
      if (nsec === null) d.items.delete(K.NOSTR_NSEC_STORAGE_KEY);
      else d.items.set(K.NOSTR_NSEC_STORAGE_KEY, nsec);
      const left = idOf(d);
      expect(await nextStart(d)).toEqual({ _tag: "Settled" });
      expect(idOf(d)).toEqual({ ...left, pending: false });
    },
  );
});
