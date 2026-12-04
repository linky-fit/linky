import { beforeEach, describe, expect, it } from "vitest";
import { memoryKv } from "../testing/appRegistry";
import {
  beaconTradeOfCashIntent,
  readBeaconEnabled,
  readBeaconIntroSeen,
  readBeaconTrade,
  writeBeaconEnabled,
  writeBeaconIntroSeen,
  writeBeaconTrade,
} from "./beaconSettings";

describe("beacon settings", () => {
  let kv = memoryKv().kv;
  beforeEach(() => {
    kv = memoryKv().kv;
  });

  it("defaults to off, no trade and intro not seen", () => {
    expect(readBeaconEnabled(kv)).toBe(false);
    expect(readBeaconTrade(kv)).toBe("none");
    expect(readBeaconIntroSeen(kv)).toBe(false);
  });

  it("stores the switch as a present or absent flag", () => {
    writeBeaconEnabled(kv, true);
    expect(kv.getItem("linky.beacon.enabled.v1")).toBe("true");
    expect(readBeaconEnabled(kv)).toBe(true);

    writeBeaconEnabled(kv, false);
    expect(kv.getItem("linky.beacon.enabled.v1")).toBeNull();
    expect(readBeaconEnabled(kv)).toBe(false);
  });

  it("stores a trade and removes it for none", () => {
    writeBeaconTrade(kv, "sell");
    expect(kv.getItem("linky.beacon.trade.v1")).toBe("sell");
    expect(readBeaconTrade(kv)).toBe("sell");

    writeBeaconTrade(kv, "none");
    expect(kv.getItem("linky.beacon.trade.v1")).toBeNull();
  });

  it("remembers the intro", () => {
    writeBeaconIntroSeen(kv);
    expect(readBeaconIntroSeen(kv)).toBe(true);
  });

  it("reads unknown stored values as the defaults", () => {
    kv.setItem("linky.beacon.enabled.v1", "yes");
    kv.setItem("linky.beacon.trade.v1", "none");
    expect(readBeaconEnabled(kv)).toBe(false);
    expect(readBeaconTrade(kv)).toBe("none");
  });
});

describe("cash intent", () => {
  it("maps to the beacon trade", () => {
    expect(beaconTradeOfCashIntent("offer")).toBe("buy");
    expect(beaconTradeOfCashIntent("want")).toBe("sell");
    expect(beaconTradeOfCashIntent(null)).toBe("none");
  });
});
