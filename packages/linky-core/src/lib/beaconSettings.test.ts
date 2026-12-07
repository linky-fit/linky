import { describe, expect, it } from "vitest";
import { memoryKv } from "../testing/appRegistry";
import { readBeaconEnabled, readBeaconTrade } from "./beaconSettings";

describe("beacon settings", () => {
  it("reads unknown stored values as the defaults", () => {
    const { kv } = memoryKv();
    kv.setItem("linky.beacon.enabled.v1", "yes");
    kv.setItem("linky.beacon.trade.v1", "none");
    expect(readBeaconEnabled(kv)).toBe(false);
    expect(readBeaconTrade(kv)).toBe("none");
  });
});
