import { derivePubkey, NostrSecretKey } from "@linky-fit/linkstr";
import { describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => {
  const calls: Array<ReadonlyArray<string>> = [];
  const listeners = new Map<string, (event: { detail: string }) => void>();
  const appState = new Set<(state: string) => void>();
  const record =
    (name: string) =>
    (...args: ReadonlyArray<string>) =>
      void calls.push([name, ...args]);
  const module = {
    getPermissionState: () => "granted",
    takeStoppedByUser: () => true,
    requestPermissions: record("requestPermissions"),
    setKeys: record("setKeys"),
    setTrade: record("setTrade"),
    setIdentity: record("setIdentity"),
    start: record("start"),
    stop: () => {
      throw new Error("radio gone");
    },
    startIdentityScan: record("startIdentityScan"),
    stopIdentityScan: record("stopIdentityScan"),
    clearStoredState: record("clearStoredState"),
    stopConfirmed: (): Promise<boolean> => native.stopConfirmed(),
    addListener: (
      eventName: string,
      listener: (event: { detail: string }) => void,
    ) => {
      listeners.set(eventName, listener);
      return { remove: () => listeners.delete(eventName) };
    },
  };
  return {
    calls,
    appState,
    module,
    stopConfirmed: (): Promise<boolean> => Promise.resolve(true),
    emit: (eventName: string, detail: string) =>
      listeners.get(eventName)?.({ detail }),
  };
});

vi.mock("expo", () => ({
  requireOptionalNativeModule: () => native.module,
}));
vi.mock("react-native", async () => ({
  AppState: {
    addEventListener: (_: string, listener: (state: string) => void) => {
      native.appState.add(listener);
      return { remove: () => native.appState.delete(listener) };
    },
  },
}));

const { beaconModulePort, clearBeaconModuleState, stopBeaconModuleConfirmed } =
  await import("./beaconModulePort");

const alice = derivePubkey(NostrSecretKey.make(new Uint8Array(32).fill(1)));

describe("the beacon port over modules/beacon", () => {
  it("passes the store's calls to the module, the key table as the shell's JSON", () => {
    const key = {
      pubkey: alice,
      beaconKeyHex: "11".repeat(32),
      priority: 0,
      name: "Alice",
    };
    beaconModulePort.setIdentity(alice);
    beaconModulePort.setKeys([key]);
    beaconModulePort.setTrade("sell");
    beaconModulePort.start();
    clearBeaconModuleState();

    expect(native.calls).toEqual([
      ["setIdentity", alice],
      ["setKeys", JSON.stringify([key])],
      ["setTrade", "sell"],
      ["start"],
      ["clearStoredState"],
    ]);
    expect(beaconModulePort.permissionState()).toBe("granted");
    expect(beaconModulePort.takeStoppedByUser()).toBe(true);
  });

  it("logs a failed call without its arguments and reports it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    beaconModulePort.stop();
    expect(warn).toHaveBeenCalledWith(
      "[linky][beacon] native call failed",
      expect.any(Error),
    );
    warn.mockRestore();
  });

  it("decodes the module's events and drops malformed ones", () => {
    const nearby = vi.fn();
    const identities = vi.fn();
    const status = vi.fn();
    beaconModulePort.onNearby(nearby);
    beaconModulePort.onIdentities(identities);
    beaconModulePort.onStatus(status);

    native.emit(
      "linky-beacon-nearby",
      JSON.stringify({
        contacts: [{ pubkey: alice, state: "buy", lastSeenMs: 5 }],
      }),
    );
    native.emit(
      "linky-beacon-identities",
      JSON.stringify({ pubkeys: [alice.toUpperCase(), "nope"] }),
    );
    native.emit("linky-beacon-status", "{");

    expect(nearby).toHaveBeenCalledWith([
      { pubkey: alice, state: "buy", lastSeenMs: 5 },
    ]);
    expect(identities).toHaveBeenCalledWith([alice]);
    expect(status).not.toHaveBeenCalled();
  });

  it("calls back when the app returns to the foreground", () => {
    const foreground = vi.fn();
    beaconModulePort.onForeground(foreground);
    for (const listener of native.appState) listener("background");
    for (const listener of native.appState) listener("active");
    expect(foreground).toHaveBeenCalledTimes(1);
  });

  it("answers once native confirms the radio is down, and false when it does not in time or fails", async () => {
    native.stopConfirmed = () => Promise.resolve(true);
    expect(await stopBeaconModuleConfirmed()).toBe(true);

    native.stopConfirmed = () => Promise.resolve(false);
    expect(await stopBeaconModuleConfirmed()).toBe(false);

    vi.useFakeTimers();
    native.stopConfirmed = () => new Promise<boolean>(() => {});
    const waiting = stopBeaconModuleConfirmed();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await waiting).toBe(false);
    vi.useRealTimers();

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    native.stopConfirmed = () => Promise.reject(new Error("radio gone"));
    expect(await stopBeaconModuleConfirmed()).toBe(false);
    warn.mockRestore();
  });
});
