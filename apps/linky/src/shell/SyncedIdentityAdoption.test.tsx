import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { finishedIdentitySwitchAtom } from "../settings/identity/pendingIdentitySync";

const fake = vi.hoisted(() => {
  const steps: string[] = [];
  return {
    steps,
    adopt: vi.fn(async () => void steps.push("adopt")),
    stopBeacon: vi.fn(() => void steps.push("stopBeacon")),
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
vi.mock("../beacon/beaconStore", () => ({
  beaconStore: { stopBeaconForIdentityChange: fake.stopBeacon },
}));

import { SyncedIdentityAdoption } from "./SyncedIdentityAdoption";

afterEach(() => {
  fake.adopt.mockClear();
  fake.stopBeacon.mockClear();
  fake.steps.length = 0;
});

describe("SyncedIdentityAdoption", () => {
  it("adopts the identity another device made active", async () => {
    await render(<SyncedIdentityAdoption />);
    expect(fake.adopt).toHaveBeenCalledOnce();
  });

  it("stops the beacon before the identity changes", async () => {
    await render(<SyncedIdentityAdoption />);
    expect(fake.steps).toEqual(["stopBeacon", "adopt"]);
  });

  it("adopts nothing in a start that finished this device's own switch, whose row may still be the older one", async () => {
    const registry = makeTestAppRegistry();
    registry.set(finishedIdentitySwitchAtom, true);
    await render(<SyncedIdentityAdoption />, registry);
    expect(fake.adopt).not.toHaveBeenCalled();
    expect(fake.stopBeacon).not.toHaveBeenCalled();
  });
});
