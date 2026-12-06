import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { finishedIdentitySwitchAtom } from "../settings/identity/pendingIdentitySync";

const fake = vi.hoisted(() => {
  const steps: string[] = [];
  const beacon = { stops: true };
  const adoption = { restarts: true };
  return {
    steps,
    beacon,
    adoption,
    adopt: vi.fn(async () => {
      steps.push("adopt");
      return adoption.restarts;
    }),
    stopBeacon: vi.fn(async () => {
      steps.push("stopBeacon");
      return beacon.stops;
    }),
  };
});

vi.mock("@linky-fit/linky-core/react/useSyncedNostrIdentity", () => ({
  useSyncedNostrIdentityToAdopt: () => ({
    nsec: "nsec1older",
    npub: null,
    source: "derived",
    switchedAtSec: null,
  }),
}));
vi.mock("./adoptSyncedIdentity", () => ({ adoptSyncedIdentity: fake.adopt }));
vi.mock("../beacon/identityChange", () => ({
  stopBeaconBeforeIdentityChange: fake.stopBeacon,
  identityChangeAbandoned: () => fake.steps.push("beaconBack"),
}));

import { SyncedIdentityAdoption } from "./SyncedIdentityAdoption";

afterEach(() => {
  fake.adopt.mockClear();
  fake.stopBeacon.mockClear();
  fake.steps.length = 0;
  fake.beacon.stops = true;
  fake.adoption.restarts = true;
});

describe("SyncedIdentityAdoption", () => {
  it("adopts the identity another device made active", async () => {
    await render(<SyncedIdentityAdoption />);
    expect(fake.adopt).toHaveBeenCalledOnce();
  });

  it("waits for the beacon to stop before the identity changes", async () => {
    await render(<SyncedIdentityAdoption />);
    expect(fake.steps).toEqual(["stopBeacon", "adopt"]);
  });

  it("leaves the adoption to the next launch while the beacon does not confirm it stopped", async () => {
    fake.beacon.stops = false;
    await render(<SyncedIdentityAdoption />);
    expect(fake.steps).toEqual(["stopBeacon"]);
  });

  it("gives the beacon back when the device did not keep the adopted identity", async () => {
    fake.adoption.restarts = false;
    await render(<SyncedIdentityAdoption />);
    await vi.waitFor(() =>
      expect(fake.steps).toEqual(["stopBeacon", "adopt", "beaconBack"]),
    );
  });

  it("adopts nothing in a start that finished this device's own switch, whose row may still be the older one", async () => {
    const registry = makeTestAppRegistry();
    registry.set(finishedIdentitySwitchAtom, true);
    await render(<SyncedIdentityAdoption />, registry);
    expect(fake.adopt).not.toHaveBeenCalled();
    expect(fake.stopBeacon).not.toHaveBeenCalled();
  });
});
