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
  proxyPayments: [...outsideAppStore, "appStore", "testFlight"],
  cashIntent: everywhere,
  listings: everywhere,
  voiceCalls: ["web", "android", "development"],
  onchainTransfers: outsideAppStore,
  otaUpdateSettings: outsideAppStore,
  nightlyUpdates: ["android", "development"],
} satisfies Record<string, readonly Distribution[]>;

export type Feature = keyof typeof catalog;

let distribution: Distribution = "unknown";

/** The app resolves the installer once per JS runtime, including headless launches. */
export const installDistribution = (source: Distribution): Distribution => {
  distribution = source;
  return source;
};

/** Native launch handlers need the same catalog before JS starts. */
export const distributionsFor = (feature: Feature): readonly Distribution[] =>
  catalog[feature];

export const isFeatureEnabled = (feature: Feature): boolean =>
  distributionsFor(feature).includes(distribution);
