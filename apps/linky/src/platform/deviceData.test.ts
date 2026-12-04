// @vitest-environment jsdom
import {
  makeTestAppRegistry,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { describe, expect, it, vi } from "vitest";
import { finishPendingSignOut, wipeDeviceData } from "./deviceData";
import { isLogoutPending } from "./logoutWipe.web";

const pushCopy = vi.hoisted(() => ({
  clear: vi.fn(async () => {}),
}));
vi.mock("./pushNsecStorage.web", () => ({
  clearStoredPushNsec: pushCopy.clear,
}));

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
