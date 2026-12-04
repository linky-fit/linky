import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { describe, expect, it, vi } from "vitest";
import { IDENTITY_SWITCH_PENDING_STORAGE_KEY } from "../settings/identity/storedIdentitySwitch";
import { finishPendingSignOut, wipeDeviceData } from "./deviceData.native";

const NSEC = "linky.nostr_nsec";
const WALLET_COUNTER = "linky.cashu.counter";

/** The phone's storage; `failing` names the operations that fail. */
const phone = vi.hoisted(() => ({
  database: "linky-database",
  kv: new Map<string, string>(),
  secrets: new Map<string, string>(),
  databases: new Set<string>(),
  inspectorLogRows: 0,
  failing: new Set<string>(),
  readSecret: vi.fn((key: string) => Promise.resolve(phone.secrets.get(key))),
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
        : Promise.resolve(void phone.secrets.delete(key)),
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
  phone.kv = new Map([[WALLET_COUNTER, "7"]]);
  phone.secrets = new Map([
    [NSEC, "nsec1"],
    [IDENTITY_SWITCH_PENDING_STORAGE_KEY, "{}"],
  ]);
  phone.databases = new Set([phone.database]);
  phone.inspectorLogRows = 3;
  phone.failing = new Set();
  phone.readSecret.mockClear();
  await wipeDeviceData(makeTestAppRegistry());
};

const signedOutWithNothingLeft = () =>
  phone.kv.size + phone.secrets.size + phone.inspectorLogRows === 0;

describe("logging out on a phone", () => {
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
