import {
  makeTestAppRegistry,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { afterEach, describe, expect, it, vi } from "vitest";

const marker = vi.hoisted(() => ({ steps: new Array<string>() }));
vi.mock("./platform/deviceData", () => ({
  wipeDeviceData: async () => void marker.steps.push("wipe"),
}));
vi.mock("./beacon/beaconStore", () => ({
  clearBeaconDeviceState: () => marker.steps.push("clearBeacon"),
}));
vi.mock("./beacon/identityChange", () => ({
  stopBeaconBeforeIdentityChange: async () => {
    marker.steps.push("stopBeacon");
    return true;
  },
  identityChangeAbandoned: () => marker.steps.push("beaconBack"),
}));

import { walletWithMove } from "../test/walletMove";
import { inboundLinks } from "./links/pendingLinks";
import { signOut } from "./signOut";

afterEach(() => {
  inboundLinks.reset();
  vi.useRealTimers();
});

const signOutDuringMove = (wallet: ReturnType<typeof walletWithMove>) => {
  marker.steps.length = 0;
  const base = testPlatformPorts();
  const registry = makeTestAppRegistry({
    ports: { ...base, lifecycle: { ...base.lifecycle, ...wallet.work } },
  });
  return signOut(registry).then(
    () => "restarting",
    (e: unknown) => (e instanceof Error ? e.message : "rejected"),
  );
};

describe("signOut during mint move", () => {
  it("waits for the move to claim before wiping and restarting", async () => {
    const wallet = walletWithMove();
    const moving = wallet.startMove();
    await vi.waitFor(() => expect(wallet.steps).toEqual(["melt sent"]));
    const signingOut = signOutDuringMove(wallet);
    await new Promise((r) => setTimeout(r, 10));
    expect(marker.steps).toEqual([]);
    wallet.answerMelt();
    await moving;
    expect(await signingOut).toBe("restarting");
    expect(wallet.steps).toEqual(["melt sent", "claim minted"]);
    expect(marker.steps).toEqual(["stopBeacon", "clearBeacon", "wipe"]);
    await vi.waitFor(() => expect(wallet.restart).toHaveBeenCalledOnce());
  });

  it("aborts after 30 s without wiping when move is still running", async () => {
    vi.useFakeTimers();
    const wallet = walletWithMove();
    void wallet.startMove();
    await vi.waitFor(() => expect(wallet.steps).toEqual(["melt sent"]));
    const signingOut = signOutDuringMove(wallet);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await signingOut).toBe(
      "A payment is still running. Try again once it has finished.",
    );
    expect(marker.steps).toEqual([]);
    expect(wallet.restart).not.toHaveBeenCalled();
    wallet.answerMelt();
    await vi.waitFor(() =>
      expect(wallet.steps).toEqual(["melt sent", "claim minted"]),
    );
  });
});
