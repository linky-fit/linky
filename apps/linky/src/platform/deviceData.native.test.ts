import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IDENTITY_SWITCH_PENDING_STORAGE_KEY } from "../settings/identity/storedIdentitySwitch";
import { finishPendingSignOut, wipeDeviceData } from "./deviceData.native";

const NSEC = "linky.nostr_nsec";
const SEED = "linky.nostr_slip39_seed";
const WALLET_COUNTER = "linky.cashu.counter";
const LOCAL_DATA = "linky.localData";

/** The phone's storage; `failing` names the operations that fail. */
const phone = vi.hoisted(() => ({
  database: "linky-database",
  kv: new Map<string, string>(),
  secrets: new Map<string, string>(),
  databases: new Set<string>(),
  inspectorLogRows: 0,
  failing: new Set<string>(),
  readSecret: vi.fn((key: string) =>
    phone.failing.has("secureStoreRead")
      ? Promise.reject(new Error("keychain locked"))
      : phone.failing.has("secureStoreReadHangs")
        ? new Promise<never>(() => {})
        : Promise.resolve(phone.secrets.get(key) ?? null),
  ),
  events: new Array<{ tag: string; payload: unknown }>(),
  /** Each step that ran, the beacon's stop among them. */
  steps: new Array<string>(),
}));

vi.mock("../beacon/beaconStore", () => ({
  stopNativeBeaconConfirmed: async () => {
    phone.steps.push("stopBeacon");
    return !phone.failing.has("beaconStop");
  },
}));

vi.mock("@linky-fit/linky-core/inspector/appLog", () => ({
  reportAppLog: (row: { tag: string; payload: unknown }) =>
    void phone.events.push(row),
}));

vi.mock("./deviceStorage.native", () => ({
  deviceStorage: {
    getItem: (key: string) => phone.kv.get(key) ?? null,
    setItem: (key: string, value: string) => void phone.kv.set(key, value),
  },
  clearDeviceStorage: () => {
    if (phone.failing.has("deviceStorage")) throw new Error("disk I/O error");
    phone.kv.clear();
  },
}));

vi.mock("../inspector/appInspector", () => ({
  appInspector: {
    log: {
      clear: async () => {
        if (phone.failing.has("inspectorLog"))
          throw new Error("database is locked");
        phone.inspectorLogRows = 0;
      },
    },
  },
}));

vi.mock("./secureStore.native", () => ({
  deviceSecureStore: {
    getItemAsync: phone.readSecret,
    deleteItemAsync: (key: string) =>
      phone.failing.has("secureStore")
        ? Promise.reject(new Error("keystore unavailable"))
        : phone.failing.has("secureStoreDeleteHangs")
          ? new Promise<never>(() => {})
          : Promise.resolve(
              void (phone.steps.push("deleteSecret"),
              phone.secrets.delete(key)),
            ),
  },
}));

vi.mock("@linky-fit/linky-core/state/session/evolu", async () => {
  const { Atom } = await import("effect/reactivity");
  return { evoluAtom: Atom.make({ evolu: { name: phone.database } }) };
});

vi.mock("./evoluRun", () => ({
  createEvoluRun: () =>
    Object.assign((task: () => Promise<{ ok: boolean }>) => task(), {
      deps: {
        deleteDatabaseFiles: (name: string) => () => {
          if (phone.failing.has("deleteDatabase"))
            return Promise.resolve({
              ok: false,
              error: { type: "DatabaseHeldError" },
            });
          phone.databases.delete(name);
          return Promise.resolve({ ok: true });
        },
      },
    }),
}));

const signInAndLogOut = async () => {
  phone.kv = new Map([
    [LOCAL_DATA, "1"],
    [WALLET_COUNTER, "7"],
  ]);
  phone.secrets = new Map([
    [NSEC, "nsec1"],
    [IDENTITY_SWITCH_PENDING_STORAGE_KEY, "{}"],
  ]);
  phone.databases = new Set([phone.database]);
  phone.inspectorLogRows = 3;
  phone.failing = new Set();
  phone.steps.length = 0;
  phone.readSecret.mockClear();
  await wipeDeviceData(makeTestAppRegistry());
};

const signedOutWithNothingLeft = () =>
  phone.kv.size + phone.secrets.size + phone.inspectorLogRows === 0;

describe("logging out on a phone", () => {
  it("waits for the beacon to stop before it erases the identity, and keeps the logout pending while it does not", async () => {
    await signInAndLogOut();
    phone.failing.add("beaconStop");
    await expect(finishPendingSignOut()).resolves.toBe("secretsUnavailable");
    expect(phone.secrets.get(NSEC)).toBe("nsec1");
    expect(phone.kv.get("linky.logoutPending")).toBe(phone.database);

    phone.failing.clear();
    await expect(finishPendingSignOut()).resolves.toBe("restart");
    expect(phone.steps.indexOf("stopBeacon")).toBeLessThan(
      phone.steps.indexOf("deleteSecret"),
    );
  });

  it("finishes at the next start without reading a secret, past a database that is not deleted", async () => {
    await signInAndLogOut();
    await expect(finishPendingSignOut()).resolves.toBe("restart");
    expect(signedOutWithNothingLeft() && phone.databases.size === 0).toBe(true);
    expect(phone.readSecret).not.toHaveBeenCalled();
    await expect(finishPendingSignOut()).resolves.toBe("none");

    await signInAndLogOut();
    phone.failing.add("deleteDatabase");
    await expect(finishPendingSignOut()).resolves.toBe("restart");
    expect(signedOutWithNothingLeft()).toBe(true);
  });

  it("erases the identity and the inspector's log each whatever the other does, and keeps the logout pending until they and the key-value storage are gone", async () => {
    await signInAndLogOut();
    phone.failing.add("secureStore");
    await expect(finishPendingSignOut()).resolves.toBe("secretsUnavailable");
    expect(phone.inspectorLogRows).toBe(0);
    expect(phone.kv.get("linky.logoutPending")).toBe(phone.database);
    phone.failing.clear();
    await expect(finishPendingSignOut()).resolves.toBe("restart");
    expect(signedOutWithNothingLeft()).toBe(true);

    await signInAndLogOut();
    phone.failing.add("deviceStorage");
    await expect(finishPendingSignOut()).resolves.toBe("secretsUnavailable");
    expect(phone.kv.get("linky.logoutPending")).toBe(phone.database);
    phone.failing.clear();
    await expect(finishPendingSignOut()).resolves.toBe("restart");
    expect(signedOutWithNothingLeft()).toBe(true);

    await signInAndLogOut();
    phone.failing.add("inspectorLog");
    await expect(finishPendingSignOut()).resolves.toBe("secretsUnavailable");
    expect(phone.secrets.size).toBe(0);
    expect(phone.kv.get("linky.logoutPending")).toBe(phone.database);
    phone.failing.clear();
    await expect(finishPendingSignOut()).resolves.toBe("restart");
    expect(signedOutWithNothingLeft()).toBe(true);
  });
});

const IDENTITY: ReadonlyArray<readonly [string, string]> = [
  [NSEC, "nsec1"],
  [SEED, "seed words"],
];

/** A phone at start, with `kv` as its key-value storage and `secrets` in its secure store. */
const phoneWith = (
  kv: ReadonlyArray<readonly [string, string]>,
  secrets = IDENTITY,
) => {
  phone.kv = new Map(kv);
  phone.secrets = new Map(secrets);
  phone.databases = new Set();
  phone.failing = new Set();
  phone.events.length = 0;
  phone.steps.length = 0;
  phone.readSecret.mockClear();
};

describe("starting without local data", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("removes an identity a fresh install finds in the secure store, once, and reports no secret", async () => {
    phoneWith([]);
    await expect(finishPendingSignOut()).resolves.toBe("none");
    expect(phone.secrets.size).toBe(0);
    expect(phone.kv.has(LOCAL_DATA)).toBe(true);
    expect(phone.events).toEqual([
      expect.objectContaining({ tag: "auth.leftoverIdentity" }),
    ]);
    expect(JSON.stringify(phone.events)).not.toMatch(/nsec1|seed words/);

    phone.secrets.set(NSEC, "nsec2");
    phone.readSecret.mockClear();
    await expect(finishPendingSignOut()).resolves.toBe("none");
    expect(phone.secrets.get(NSEC)).toBe("nsec2");
    expect(phone.readSecret).not.toHaveBeenCalled();
  });

  it("waits for the beacon to stop before it removes a leftover identity, and keeps it while it does not", async () => {
    phoneWith([]);
    phone.failing.add("beaconStop");
    await expect(finishPendingSignOut()).resolves.toBe("secretsUnavailable");
    expect(phone.secrets.size).toBe(2);

    phone.failing.clear();
    await expect(finishPendingSignOut()).resolves.toBe("none");
    expect(phone.secrets.size).toBe(0);
    expect(phone.steps.indexOf("stopBeacon")).toBeLessThan(
      phone.steps.indexOf("deleteSecret"),
    );
  });

  it("keeps the identity of a device with its local data, also once the user cleared the Evolu data", async () => {
    phoneWith([[LOCAL_DATA, "1"]]);
    await expect(finishPendingSignOut()).resolves.toBe("none");
    expect(phone.secrets.size).toBe(2);
    expect(phone.readSecret).not.toHaveBeenCalled();

    phoneWith([
      [LOCAL_DATA, "1"],
      ["linky.evolu.wipePending.v1", "{}"],
    ]);
    await expect(finishPendingSignOut()).resolves.toBe("none");
    expect(phone.secrets.size).toBe(2);
    expect(phone.events).toEqual([]);
  });

  it("removes nothing while the secure store cannot be read or does not delete, and tries again at the next start", async () => {
    phoneWith([]);
    phone.failing.add("secureStoreRead");
    await expect(finishPendingSignOut()).resolves.toBe("secretsUnavailable");
    expect(phone.secrets.size).toBe(2);
    expect(phone.kv.has(LOCAL_DATA)).toBe(false);

    phone.failing = new Set(["secureStore"]);
    await expect(finishPendingSignOut()).resolves.toBe("secretsUnavailable");
    expect(phone.kv.has(LOCAL_DATA)).toBe(false);

    phone.failing.clear();
    await expect(finishPendingSignOut()).resolves.toBe("none");
    expect(phone.secrets.size).toBe(0);
  });

  it("treats a secure store that does not answer in time as unavailable, and checks again at the next start", async () => {
    vi.useFakeTimers();
    phoneWith([]);
    phone.failing.add("secureStoreReadHangs");
    const reading = finishPendingSignOut();
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(reading).resolves.toBe("secretsUnavailable");
    expect(phone.secrets.size).toBe(2);
    expect(phone.kv.has(LOCAL_DATA)).toBe(false);

    phone.failing = new Set(["secureStoreDeleteHangs"]);
    const deleting = finishPendingSignOut();
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(deleting).resolves.toBe("secretsUnavailable");
    expect(phone.secrets.size).toBe(2);
    expect(phone.kv.has(LOCAL_DATA)).toBe(false);

    phone.failing.clear();
    await expect(finishPendingSignOut()).resolves.toBe("none");
    expect(phone.secrets.size).toBe(0);
    expect(phone.kv.has(LOCAL_DATA)).toBe(true);
  });

  it("removes an unfinished identity switch with the identity, and leaves one on a device with its data to settle", async () => {
    const switching = [
      ...IDENTITY,
      [IDENTITY_SWITCH_PENDING_STORAGE_KEY, "{}"],
    ] as const;
    phoneWith([], switching);
    await finishPendingSignOut();
    expect(phone.secrets.size).toBe(0);

    phoneWith([[LOCAL_DATA, "1"]], switching);
    await finishPendingSignOut();
    expect(phone.secrets.size).toBe(3);
  });

  it("finishes a pending sign-out, whose restart then starts signed out with its local data marked", async () => {
    phoneWith([
      [LOCAL_DATA, "1"],
      ["linky.logoutPending", phone.database],
    ]);
    await expect(finishPendingSignOut()).resolves.toBe("restart");
    expect(phone.kv.size + phone.secrets.size).toBe(0);
    await expect(finishPendingSignOut()).resolves.toBe("none");
    expect([...phone.kv.keys()]).toEqual([LOCAL_DATA]);
    expect(phone.events).toEqual([]);
  });
});
