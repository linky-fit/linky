const everywhere = [
  "web",
  "android",
  "appStore",
  "testFlight",
  "iosMarketplace",
  "development",
  "unknown",
] as const;

export type Distribution = (typeof everywhere)[number];

const outsideAppStore = [
  "web",
  "android",
  "iosMarketplace",
  "development",
] as const;
const catalog = {
  purchaseLightningAddress: outsideAppStore,
  supportLinky: outsideAppStore,
  recurringSupportLinky: outsideAppStore,
  proxyPayments: everywhere,
  cashIntent: everywhere,
  listings: everywhere,
  voiceCalls: outsideAppStore,
  onchainTransfers: outsideAppStore,
  nightlyUpdates: ["android", "development"],
} satisfies Record<string, readonly Distribution[]>;

export type Feature = keyof typeof catalog;

let distribution: Distribution = "unknown";

/** The app resolves the installer once per JS runtime, including headless launches. */
export const installDistribution = (source: Distribution): Distribution => {
  distribution = source;
  return source;
};

export const isFeatureEnabled = (feature: Feature): boolean => {
  const allowed: readonly Distribution[] = catalog[feature];
  return allowed.includes(distribution);
};
