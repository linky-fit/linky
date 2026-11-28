import type { SecretRead } from "@linky-fit/linky-core/platform/ports";
import {
  makeTestAppRegistry,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { describe, expect, it, vi } from "vitest";
import { finishPendingSignOut, wipeDeviceData } from "./deviceData.native";

const NSEC = "linky.nostr_nsec";
const APP_MNEMONIC = "linky.initialMnemonic";
const WALLET_COUNTER = "linky.cashu.counter";

/** The phone's storage; `killAt` names the step the app is killed before. */
const phone = vi.hoisted(() => {
  const state: {
    kv: Map<string, string>;
    secrets: Map<string, string>;
    databases: Set<string>;
    killAt: string | null;
    step: (name: string) => void;
  } = {
    kv: new Map(),
    secrets: new Map(),
    databases: new Set(),
    killAt: null,
    step: (name: string) => {
      if (state.killAt !== name) return;
      state.killAt = null;
      throw new Error(`killed before ${name}`);
    },
  };
  return state;
});

vi.mock("./deviceStorage.native", () => ({
  deviceStorage: {
    getItem: (key: string) => phone.kv.get(key) ?? null,
    setItem: (key: string, value: string) => void phone.kv.set(key, value),
  },
  clearDeviceStorage: () => {
    phone.step("clearDeviceStorage");
    phone.kv.clear();
  },
}));

vi.mock("./evoluRun", () => ({ createEvoluRun: () => ({}) }));

vi.mock("@linky-fit/linksync/evolu", () => ({
  openLinkyEvolu: (_run: unknown, { mnemonic }: { mnemonic: string }) =>
    Promise.resolve({
      deleteDatabase: () => {
        phone.step("deleteDatabase");
        phone.databases.delete(mnemonic);
        return Promise.resolve({ ok: true });
      },
    }),
}));

const ports = () => {
  const base = testPlatformPorts();
  return {
    ...base,
    secrets: {
      ...base.secrets,
      read: (key: string): Promise<SecretRead> => {
        const value = phone.secrets.get(key);
        return Promise.resolve(
          value === undefined ? { _tag: "Missing" } : { _tag: "Found", value },
        );
      },
      clearIdentity: () => {
        phone.step("clearIdentity");
        phone.secrets.clear();
        return Promise.resolve();
      },
    },
  };
};

const signIn = () => {
  phone.kv = new Map([[WALLET_COUNTER, "7"]]);
  phone.secrets = new Map([
    [NSEC, "nsec1"],
    [APP_MNEMONIC, "app"],
  ]);
  phone.databases = new Set(["app"]);
};

describe("logging out on a phone", () => {
  it.each(["deleteDatabase", "clearIdentity", "clearDeviceStorage"])(
    "finishes at the next start a logout killed before %s, never signed in without the wallet's storage",
    async (killAt) => {
      signIn();
      await wipeDeviceData(makeTestAppRegistry());

      phone.killAt = killAt;
      await expect(finishPendingSignOut(ports())).rejects.toThrow(killAt);
      expect(phone.secrets.has(NSEC) && !phone.kv.has(WALLET_COUNTER)).toBe(
        false,
      );

      await expect(finishPendingSignOut(ports())).resolves.toBe(true);
      expect(phone.kv.size + phone.secrets.size + phone.databases.size).toBe(0);
      await expect(finishPendingSignOut(ports())).resolves.toBe(false);
    },
  );
});
