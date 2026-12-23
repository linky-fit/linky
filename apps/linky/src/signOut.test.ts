import {
  makeTestAppRegistry,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { afterEach, describe, expect, it, vi } from "vitest";

const marker = vi.hoisted(() => ({
  refused: false,
  beaconStops: true,
  steps: new Array<string>(),
}));
vi.mock("./platform/deviceData", () => ({
  wipeDeviceData: async () => {
    marker.steps.push("wipe");
    if (marker.refused) throw new Error("storage refused the logout marker");
  },
}));
vi.mock("./beacon/beaconStore", () => ({
  clearBeaconDeviceState: () => marker.steps.push("clearBeacon"),
}));
vi.mock("./beacon/identityChange", () => ({
  stopBeaconBeforeIdentityChange: async () => {
    marker.steps.push("stopBeacon");
    return marker.beaconStops;
  },
  identityChangeAbandoned: () => marker.steps.push("beaconBack"),
}));

import { walletWithMove } from "../test/walletMove";
import { inboundLinks } from "./links/pendingLinks";
import { localizedErrorKey } from "@linky-fit/linky-core/utils/localizedError";
import { signOut } from "./signOut";

afterEach(() => {
  inboundLinks.reset();
  vi.useRealTimers();
});

/** Signs out over the app's wallet work while a move between mints waits for its melt's answer. */
const signOutDuringMove = (wallet: ReturnType<typeof walletWithMove>) => {
  marker.refused = false;
  marker.beaconStops = true;
  marker.steps.length = 0;
  const base = testPlatformPorts();
  const registry = makeTestAppRegistry({
    ports: { ...base, lifecycle: { ...base.lifecycle, ...wallet.work } },
  });
  return signOut(registry).then(
    () => "restarting",
    (error: unknown) => localizedErrorKey(error, "logoutNotStarted"),
  );
};

describe("a sign-out while a move between mints runs", () => {
  it("lets the move make its claim, under its lease, before the logout begins", async () => {
    const wallet = walletWithMove();
    const moving = wallet.startMove();
    await vi.waitFor(() => expect(wallet.steps).toEqual(["melt sent"]));

    const signingOut = signOutDuringMove(wallet);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(marker.steps).toEqual([]);
    wallet.answerMelt();
    await moving;

    expect(await signingOut).toBe("restarting");
    expect(wallet.steps).toEqual(["melt sent", "claim minted"]);
    expect(marker.steps).toEqual(["stopBeacon", "clearBeacon", "wipe"]);
    await vi.waitFor(() => expect(wallet.restart).toHaveBeenCalledOnce());
  });

  it("does not begin, and changes nothing, while the move runs past 30 s", async () => {
    vi.useFakeTimers();
    const wallet = walletWithMove();
    void wallet.startMove();
    await vi.waitFor(() => expect(wallet.steps).toEqual(["melt sent"]));

    const signingOut = signOutDuringMove(wallet);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await signingOut).toBe("walletBusy");
    expect(marker.steps).toEqual([]);
    expect(wallet.restart).not.toHaveBeenCalled();
    wallet.answerMelt();
    await vi.waitFor(() =>
      expect(wallet.steps).toEqual(["melt sent", "claim minted"]),
    );
  });
});

describe("a sign-out the device does not take", () => {
  it.each([
    [
      "the beacon keeps running",
      { beaconStops: false, refused: false },
      ["stopBeacon"],
      "beaconNotStopped",
    ],
    [
      "the storage refuses it",
      { beaconStops: true, refused: true },
      ["stopBeacon", "clearBeacon", "wipe", "beaconBack"],
      "logoutNotStarted",
    ],
  ])("rejects without a restart when %s", async (_, device, steps, key) => {
    Object.assign(marker, device, { steps: [] });
    const reload = vi.fn();
    const base = testPlatformPorts();
    const registry = makeTestAppRegistry({
      ports: { ...base, lifecycle: { ...base.lifecycle, reload } },
    });

    const failure = await signOut(registry).catch((error: unknown) => error);
    expect(localizedErrorKey(failure, "logoutNotStarted")).toBe(key);
    expect(marker.steps).toEqual(steps);
    expect(reload).not.toHaveBeenCalled();
  });
});
