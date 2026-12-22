import { expect, it } from "vitest";
import { installDistribution, isFeatureEnabled } from "./features";

it.each([
  ["appStore", false, false],
  ["testFlight", false, false],
  ["unknown", false, false],
  ["iosMarketplace", true, false],
  ["development", true, true],
  ["android", true, true],
  ["web", true, false],
] as const)(
  "applies the %s feature catalog",
  (distribution, outsideAppStore, nightly) => {
    installDistribution(distribution);
    expect(isFeatureEnabled("voiceCalls")).toBe(outsideAppStore);
    expect(isFeatureEnabled("onchainTransfers")).toBe(outsideAppStore);
    expect(isFeatureEnabled("otaUpdateSettings")).toBe(outsideAppStore);
    expect(isFeatureEnabled("nightlyUpdates")).toBe(nightly);
    expect(isFeatureEnabled("purchaseLightningAddress")).toBe(outsideAppStore);
    expect(isFeatureEnabled("supportLinky")).toBe(outsideAppStore);
    expect(isFeatureEnabled("recurringSupportLinky")).toBe(outsideAppStore);
    expect(isFeatureEnabled("proxyPayments")).toBe(outsideAppStore);
    expect(isFeatureEnabled("cashIntent")).toBe(true);
    expect(isFeatureEnabled("listings")).toBe(true);
  },
);
