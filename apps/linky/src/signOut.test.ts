import {
  makeTestAppRegistry,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { afterEach, describe, expect, it, vi } from "vitest";

const marker = vi.hoisted(() => ({
  refused: false,
  steps: new Array<string>(),
}));
vi.mock("./platform/deviceData", () => ({
  wipeDeviceData: async () => {
    marker.steps.push("wipe");
    if (marker.refused) throw new Error("storage refused the logout marker");
  },
}));
vi.mock("./beacon/beaconStore", () => ({
  beaconStore: {
    stopBeaconForIdentityChange: () => marker.steps.push("stopBeacon"),
  },
  clearBeaconDeviceState: () => marker.steps.push("clearBeacon"),
}));

import { inboundLinks } from "./links/pendingLinks";
import { signOut } from "./signOut";

const signOutWith = async (refused: boolean) => {
  marker.refused = refused;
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

describe("signOut", () => {
  it("takes no further link once the logout marker is written, and restarts", async () => {
    const { reload, result, link } = await signOutWith(false);
    expect(result).toBe("restarting");
    expect(link).toBeNull();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("stops the beacon and forgets its native state before the identity is wiped", async () => {
    await signOutWith(false);
    expect(marker.steps).toEqual(["stopBeacon", "clearBeacon", "wipe"]);
  });

  it("keeps handling links when the logout marker could not be written", async () => {
    const { reload, result, link } = await signOutWith(true);
    expect(result).toBe("rejected");
    expect(link).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });
});
