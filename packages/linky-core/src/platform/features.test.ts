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
  (distribution, transfersAndCalls, nightly) => {
    installDistribution(distribution);
    expect(isFeatureEnabled("voiceCalls")).toBe(transfersAndCalls);
    expect(isFeatureEnabled("onchainTransfers")).toBe(transfersAndCalls);
    expect(isFeatureEnabled("nightlyUpdates")).toBe(nightly);
    expect(isFeatureEnabled("purchaseLightningAddress")).toBe(true);
    expect(isFeatureEnabled("supportLinky")).toBe(true);
    expect(isFeatureEnabled("recurringSupportLinky")).toBe(true);
    expect(isFeatureEnabled("proxyPayments")).toBe(true);
    expect(isFeatureEnabled("cashIntent")).toBe(true);
    expect(isFeatureEnabled("listings")).toBe(true);
  },
);
