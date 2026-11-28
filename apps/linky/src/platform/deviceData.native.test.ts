import {
  makeTestAppRegistry,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { describe, expect, it, vi } from "vitest";
import { finishPendingSignOut, wipeDeviceData } from "./deviceData.native";

const NSEC = "linky.nostr_nsec";
const WALLET_COUNTER = "linky.cashu.counter";

/** The phone's storage; `failing` names the operations that fail. */
const phone = vi.hoisted(() => ({
  database: "linky-database",
  kv: new Map<string, string>(),
  secrets: new Map<string, string>(),
  databases: new Set<string>(),
  failing: new Set<string>(),
}));

vi.mock("./deviceStorage.native", () => ({
  deviceStorage: {
    getItem: (key: string) => phone.kv.get(key) ?? null,
    setItem: (key: string, value: string) => void phone.kv.set(key, value),
  },
  clearDeviceStorage: () => phone.kv.clear(),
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

const ports = () => {
  const base = testPlatformPorts();
  return {
    ...base,
    secrets: {
      ...base.secrets,
      read: vi.fn(() => Promise.reject(new Error("read a secret"))),
      clearIdentity: () => {
        if (phone.failing.has("secureStore"))
          return Promise.reject(new Error("keystore unavailable"));
        phone.secrets.clear();
        return Promise.resolve();
      },
    },
  };
};

const signInAndLogOut = async () => {
  phone.kv = new Map([[WALLET_COUNTER, "7"]]);
  phone.secrets = new Map([[NSEC, "nsec1"]]);
  phone.databases = new Set([phone.database]);
  phone.failing = new Set();
  await wipeDeviceData(makeTestAppRegistry());
};

const signedOutWithNothingLeft = () => phone.kv.size + phone.secrets.size === 0;

describe("logging out on a phone", () => {
  it("finishes at the next start without reading a secret, past a database that is not deleted, and keeps the logout pending while the secure store is unavailable", async () => {
    await signInAndLogOut();
    const finishing = ports();
    await expect(finishPendingSignOut(finishing)).resolves.toBe("restart");
    expect(signedOutWithNothingLeft() && phone.databases.size === 0).toBe(true);
    expect(finishing.secrets.read).not.toHaveBeenCalled();
    await expect(finishPendingSignOut(ports())).resolves.toBe("none");

    await signInAndLogOut();
    phone.failing.add("deleteDatabase");
    await expect(finishPendingSignOut(ports())).resolves.toBe("restart");
    expect(signedOutWithNothingLeft()).toBe(true);

    await signInAndLogOut();
    phone.failing.add("secureStore");
    await expect(finishPendingSignOut(ports())).resolves.toBe(
      "secretsUnavailable",
    );
    expect(phone.kv.get("linky.logoutPending")).toBe(phone.database);
    phone.failing.clear();
    await expect(finishPendingSignOut(ports())).resolves.toBe("restart");
    expect(signedOutWithNothingLeft()).toBe(true);
  });
});
