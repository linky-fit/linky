import {
  makeTestAppRegistry,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { afterEach, describe, expect, it, vi } from "vitest";

const marker = vi.hoisted(() => ({
  refused: false,
  beaconStops: true,
  steps: new Array<string>(),
  /** Holds the push copy's removal until it resolves. */
  removal: Promise.resolve(),
}));
vi.mock("./platform/deviceData", () => ({
  wipeDeviceData: async () => {
    marker.steps.push("wipe");
    await marker.removal;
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

import { inboundLinks } from "./links/pendingLinks";
import { makeWalletWork } from "./platform/walletWork";
import { signOut } from "./signOut";

/** Signs out over the app's wallet-work lifecycle while the push copy's removal waits; answers whether wallet work was taken meanwhile. */
const walletWorkDuringRemoval = async (refused: boolean) => {
  marker.refused = refused;
  marker.beaconStops = true;
  let finishRemoval = () => {};
  marker.removal = new Promise<void>((resolve) => (finishRemoval = resolve));
  const restart = vi.fn();
  const lifecycle = makeWalletWork(restart);
  const base = testPlatformPorts();
  const registry = makeTestAppRegistry({
    ports: { ...base, lifecycle: { ...base.lifecycle, ...lifecycle } },
  });
  const signingOut = signOut(registry).then(
    () => "restarting",
    () => "rejected",
  );
  await vi.waitFor(() => expect(marker.steps).toContain("wipe"));
  const during = await lifecycle.acquireWalletWorkGuard().then(
    (release) => (release(), "taken"),
    () => "refused",
  );
  finishRemoval();
  const result = await signingOut;
  const after = await lifecycle.acquireWalletWorkGuard().then(
    (release) => (release(), "taken"),
    () => "refused",
  );
  marker.removal = Promise.resolve();
  return { during, result, after, restart };
};

const signOutWith = async (refused: boolean, beaconStops = true) => {
  marker.refused = refused;
  marker.beaconStops = beaconStops;
  marker.steps.length = 0;
  const reload = vi.fn();
  const base = testPlatformPorts();
  const registry = makeTestAppRegistry({
    ports: { ...base, lifecycle: { ...base.lifecycle, reload } },
  });
  const result = await signOut(registry).then(
    () => "restarting",
    () => "rejected",
  );
  inboundLinks.offer({
    link: { _tag: "Text", text: "cashu:cashuBlater" },
    source: "url",
  });
  return { reload, result, link: inboundLinks.take(() => true) };
};

afterEach(() => inboundLinks.reset());

describe("wallet work during a sign-out", () => {
  it("is refused from the confirmation on, while the push copy is removed", async () => {
    const { during, result, after, restart } =
      await walletWorkDuringRemoval(false);
    expect([during, result, after]).toEqual([
      "refused",
      "restarting",
      "refused",
    ]);
    await vi.waitFor(() => expect(restart).toHaveBeenCalledOnce());
  });

  it("is taken again once the logout could not begin", async () => {
    const { during, result, after, restart } =
      await walletWorkDuringRemoval(true);
    expect([during, result, after]).toEqual(["refused", "rejected", "taken"]);
    expect(restart).not.toHaveBeenCalled();
  });
});

describe("signOut", () => {
  it("takes no further link once the logout marker is written, and restarts", async () => {
    const { reload, result, link } = await signOutWith(false);
    expect(result).toBe("restarting");
    expect(link).toBeNull();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("waits for the beacon to stop and forgets its native state before the identity is wiped", async () => {
    await signOutWith(false);
    expect(marker.steps).toEqual(["stopBeacon", "clearBeacon", "wipe"]);
  });

  it("does not begin while the beacon does not confirm it stopped", async () => {
    const { reload, result, link } = await signOutWith(false, false);
    expect(result).toBe("rejected");
    expect(marker.steps).toEqual(["stopBeacon"]);
    expect(link).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it("keeps handling links and gives the beacon back when the logout marker could not be written", async () => {
    const { reload, result, link } = await signOutWith(true);
    expect(result).toBe("rejected");
    expect(marker.steps).toEqual([
      "stopBeacon",
      "clearBeacon",
      "wipe",
      "beaconBack",
    ]);
    expect(link).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });
});
