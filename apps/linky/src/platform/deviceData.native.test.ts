import { SecretsNotSaved } from "@linky-fit/linky-core/platform";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/index";
import { describe, expect, it, vi } from "vitest";
import { IDENTITY_SWITCH_PENDING_STORAGE_KEY } from "../settings/identity/storedIdentitySwitch";
import { finishPendingSignOut, wipeDeviceData } from "./deviceData.native";
import { makeNativeSecrets, type SecureStoreApi } from "./platformShared";
const NSEC = "linky.nostr_nsec";
const SEED = "linky.nostr_slip39_seed";
const LOCAL = "linky.localData";
const phone = vi.hoisted(() => ({
  db: "linky-database",
  kv: new Map<string, string>(),
  secrets: new Map<string, string>(),
  dbs: new Set<string>(),
  logs: 0,
  failing: new Set<string>(),
  readSecret: vi.fn((k: string) =>
    phone.failing.has("secureStoreRead")
      ? Promise.reject(new Error("locked"))
      : Promise.resolve(phone.secrets.get(k) ?? null),
  ),
  events: new Array<{ tag: string; payload: unknown }>(),
}));
vi.mock("../beacon/beaconStore", () => ({
  stopNativeBeaconConfirmed: async () => !phone.failing.has("beaconStop"),
}));
vi.mock("@linky-fit/linky-core/inspector", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linky-core/inspector")>()),
  reportAppLog: (r: { tag: string; payload: unknown }) =>
    void phone.events.push(r),
}));
vi.mock("./nativeLowLevel.native", () => ({
  deviceStorage: {
    getItem: (k: string) => phone.kv.get(k) ?? null,
    setItem: (k: string, v: string) => void phone.kv.set(k, v),
  },
  clearDeviceStorage: () => {
    if (phone.failing.has("deviceStorage")) throw new Error("disk");
    phone.kv.clear();
  },
  deviceSecureStore: {
    getItemAsync: phone.readSecret,
    deleteItemAsync: (k: string) =>
      phone.failing.has("secureStore")
        ? Promise.reject(new Error("keystore"))
        : Promise.resolve(void phone.secrets.delete(k)),
  },
}));
vi.mock("../inspector/inspector", () => ({
  appInspector: {
    log: {
      clear: async () => {
        if (phone.failing.has("inspectorLog")) throw new Error("locked");
        phone.logs = 0;
      },
    },
  },
}));
vi.mock("@linky-fit/linky-core/state/session", async (orig) => {
  const { Atom } = await import("effect/reactivity");
  return {
    ...(await orig<typeof import("@linky-fit/linky-core/state/session")>()),
    evoluAtom: Atom.make({ evolu: { name: phone.db } }),
  };
});
vi.mock("./storage", () => ({
  createEvoluRun: () =>
    Object.assign((task: () => Promise<{ ok: boolean }>) => task(), {
      deps: {
        deleteDatabaseFiles: (name: string) => () => (
          phone.dbs.delete(name),
          Promise.resolve({ ok: true })
        ),
      },
    }),
}));
describe("native deviceData and secrets", () => {
  it.each(["secureStore", "deviceStorage", "inspectorLog"])(
    "keeps logout pending when %s fails and finishes once recovered",
    async (op) => {
      phone.kv = new Map([
        [LOCAL, "1"],
        ["linky.cashu.counter", "7"],
      ]);
      phone.secrets = new Map([
        [NSEC, "nsec1"],
        [IDENTITY_SWITCH_PENDING_STORAGE_KEY, "{}"],
      ]);
      phone.dbs = new Set([phone.db]);
      phone.logs = 3;
      phone.failing = new Set([op]);
      await wipeDeviceData(makeTestAppRegistry());
      await expect(finishPendingSignOut()).resolves.toBe("secretsUnavailable");
      expect(phone.kv.get("linky.logoutPending")).toBe(phone.db);
      if (op === "secureStore") expect(phone.logs).toBe(0);
      if (op === "inspectorLog") expect(phone.secrets.size).toBe(0);
      phone.failing.clear();
      await expect(finishPendingSignOut()).resolves.toBe("restart");
      expect(phone.kv.size + phone.secrets.size + phone.logs).toBe(0);
    },
  );
  it("clears leftover keychain identity on fresh install without logging secrets, keeps when localData exists", async () => {
    phone.kv = new Map();
    phone.secrets = new Map([
      [NSEC, "nsec1"],
      [SEED, "seed words"],
    ]);
    phone.events.length = 0;
    phone.readSecret.mockClear();
    await expect(finishPendingSignOut()).resolves.toBe("none");
    expect(phone.secrets.size).toBe(0);
    expect(phone.kv.has(LOCAL)).toBe(true);
    expect(JSON.stringify(phone.events)).toContain("auth.leftoverIdentity");
    expect(JSON.stringify(phone.events)).not.toMatch(/nsec1|seed words/);
    phone.secrets.set(NSEC, "nsec2");
    phone.readSecret.mockClear();
    await expect(finishPendingSignOut()).resolves.toBe("none");
    expect(phone.secrets.get(NSEC)).toBe("nsec2");
    expect(phone.readSecret).not.toHaveBeenCalled();
  });
  it("rolls back failed multi-key write, keeps single-key write on read failure, and writes sequentially", async () => {
    const fake = (refuse: string[] = []) => {
      const items = new Map<string, string>();
      const api: SecureStoreApi = {
        getItemAsync: async (k) => items.get(k) ?? null,
        setItemAsync: async (k, v) => {
          if (refuse.includes(k)) throw new Error("fail");
          items.set(k, v);
        },
        deleteItemAsync: async (k) => void items.delete(k),
      };
      return { api, items };
    };
    const multi = fake(["linky.initialMnemonic"]);
    await expect(
      makeNativeSecrets(multi.api).store.writeSet({
        [NSEC]: "nsec1",
        "linky.initialMnemonic": "a",
      }),
    ).rejects.toMatchObject({ keys: ["linky.initialMnemonic"] });
    expect(multi.items.size).toBe(0);
    const single = fake();
    single.items.set(NSEC, "old");
    let ok = true;
    await expect(
      makeNativeSecrets({
        ...single.api,
        getItemAsync: (k) =>
          ok ? single.api.getItemAsync(k) : Promise.reject(new Error("locked")),
        setItemAsync: async (k, v) => {
          await single.api.setItemAsync(k, v);
          ok = false;
        },
      }).store.writeSet({ [NSEC]: "new" }),
    ).rejects.toBeInstanceOf(SecretsNotSaved);
    expect(single.items.get(NSEC)).toBe("new");
    const seq = fake();
    void makeNativeSecrets({
      ...seq.api,
      setItemAsync: (k, v) =>
        k === "linky.initialMnemonic"
          ? new Promise(() => {})
          : seq.api.setItemAsync(k, v),
    }).store.writeSet({ "linky.initialMnemonic": "a", [NSEC]: "nsec1" });
    await new Promise((r) => setTimeout(r, 0));
    expect(seq.items.has(NSEC)).toBe(false);
  });
});
