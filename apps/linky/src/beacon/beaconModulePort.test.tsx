import { derivePubkey, NostrSecretKey } from "@linky-fit/linkstr";
import { describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => {
  const listeners = new Map<string, (event: { detail: string }) => void>();
  const appState = new Set<(state: string) => void>();
  const module = {
    getPermissionState: () => "granted",
    takeStoppedByUser: () => true,
    requestPermissions: () => undefined,
    setKeys: () => undefined,
    setTrade: () => undefined,
    setIdentity: () => undefined,
    start: () => undefined,
    stop: () => {
      throw new Error("radio gone");
    },
    startIdentityScan: () => undefined,
    stopIdentityScan: () => undefined,
    clearStoredState: () => undefined,
    stopConfirmed: (): Promise<void> => native.stopConfirmed(),
    addListener: (
      eventName: string,
      listener: (event: { detail: string }) => void,
    ) => {
      listeners.set(eventName, listener);
      return { remove: () => listeners.delete(eventName) };
    },
  };
  return {
    appState,
    module,
    stopConfirmed: (): Promise<void> => Promise.resolve(),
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

const { beaconModulePort, stopBeaconModuleConfirmed } =
  await import("./beaconModulePort");

const alice = derivePubkey(NostrSecretKey.make(new Uint8Array(32).fill(1)));

describe("the beacon port over modules/beacon", () => {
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

  it("answers true once native settles the stop, and false when native fails", async () => {
    native.stopConfirmed = () => Promise.resolve();
    expect(await stopBeaconModuleConfirmed()).toBe(true);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    native.stopConfirmed = () => Promise.reject(new Error("radio gone"));
    expect(await stopBeaconModuleConfirmed()).toBe(false);
    warn.mockRestore();
  });
});
