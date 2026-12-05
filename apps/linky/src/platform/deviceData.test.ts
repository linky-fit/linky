// @vitest-environment jsdom
import {
  IDENTITY_SECRET_KEYS,
  makeIdentitySecrets,
  type SecretStore,
} from "@linky-fit/linky-core/platform/identitySecrets";
import {
  makeTestAppRegistry,
  memoryKv,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { NOSTR_SLIP39_SEED_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { finishPendingSignOut, wipeDeviceData } from "./deviceData";
import { isLogoutPending } from "./logoutWipe.web";
import { mirroringActiveNsec } from "./pushNsecMirror.web";

const pushCopy = vi.hoisted(() => ({
  clear: vi.fn(async () => {}),
}));
vi.mock("./pushNsecStorage.web", () => ({
  clearStoredPushNsec: pushCopy.clear,
  setStoredPushNsec: async () => {},
}));
beforeEach(() => {
  pushCopy.clear.mockClear();
  localStorage.clear();
});

/** A signed-in device's registry over the Expo web store; removing `refused` fails, as a store that refuses it does. */
const signedInDevice = (refused?: string) => {
  const items = new Map<string, string>(
    IDENTITY_SECRET_KEYS.map((key) => [key, `${key} value`]),
  );
  const store: SecretStore = {
    read: async (key) => items.get(key) ?? null,
    writeSet: async () => {},
    remove: async (key) => {
      if (key === refused) throw new Error("refused");
      items.delete(key);
    },
  };
  const wipeSeedBoundState = vi.fn(async () => {});
  const ports = testPlatformPorts();
  const registry = makeTestAppRegistry({
    ports: {
      ...ports,
      secrets: {
        ...ports.secrets,
        ...makeIdentitySecrets({
          store: mirroringActiveNsec(store),
          kv: memoryKv().kv,
          wipeSeedBoundState,
        }),
      },
    },
  });
  return { items, registry, wipeSeedBoundState };
};

describe("finishPendingSignOut in a browser", () => {
  it("with nothing pending, follows a sign-out another tab starts", async () => {
    const ports = testPlatformPorts();
    const reload = vi.fn();

    await expect(
      finishPendingSignOut({
        ...ports,
        lifecycle: { ...ports.lifecycle, reload },
      }),
    ).resolves.toBe("none");
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "linky.logoutPending",
        newValue: "1",
      }),
    );

    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("wipeDeviceData in a browser", () => {
  it("clears nothing and rejects while the service worker's nsec copy cannot be removed", async () => {
    pushCopy.clear.mockRejectedValueOnce(new Error("blocked"));
    const ports = testPlatformPorts();
    const clearIdentity = vi.fn(async () => {});
    const registry = makeTestAppRegistry({
      ports: { ...ports, secrets: { ...ports.secrets, clearIdentity } },
    });

    await expect(wipeDeviceData(registry)).rejects.toThrow("blocked");
    expect(clearIdentity).not.toHaveBeenCalled();
    expect(isLogoutPending()).toBe(false);

    await wipeDeviceData(registry);
    expect(clearIdentity).toHaveBeenCalledOnce();
    expect(isLogoutPending()).toBe(true);
  });
});

describe("a sign-out over the Expo web store", () => {
  it("removes the worker's copy once, first, then clears everything", async () => {
    const device = signedInDevice();
    await wipeDeviceData(device.registry);
    expect(pushCopy.clear).toHaveBeenCalledOnce();
    expect(pushCopy.clear.mock.invocationCallOrder[0]).toBeLessThan(
      device.wipeSeedBoundState.mock.invocationCallOrder[0] ?? 0,
    );
    expect(device.items.size).toBe(0);
    expect(isLogoutPending()).toBe(true);
  });

  it("leaves the device signed in when the copy cannot be removed", async () => {
    pushCopy.clear.mockRejectedValueOnce(new Error("blocked"));
    const device = signedInDevice();
    await expect(wipeDeviceData(device.registry)).rejects.toThrow("blocked");
    expect(device.wipeSeedBoundState).not.toHaveBeenCalled();
    expect(device.items.size).toBe(IDENTITY_SECRET_KEYS.length);
    expect(isLogoutPending()).toBe(false);
  });

  it("rejects as before when a later step fails, with the copy removed once", async () => {
    const device = signedInDevice(NOSTR_SLIP39_SEED_STORAGE_KEY);
    await expect(wipeDeviceData(device.registry)).rejects.toThrow("refused");
    expect(pushCopy.clear).toHaveBeenCalledOnce();
    expect(isLogoutPending()).toBe(false);
  });
});
