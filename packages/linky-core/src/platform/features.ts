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
  voiceCalls: outsideAppStore,
  onchainTransfers: outsideAppStore,
  otaUpdateSettings: outsideAppStore,
  nightlyUpdates: ["android", "development"],
} satisfies Record<string, readonly Distribution[]>;

export type Feature = keyof typeof catalog;

let distribution: Distribution = "unknown";
let voiceSupported = true;

/** The app resolves the installer once per JS runtime, including headless launches. */
export const installDistribution = (
  source: Distribution,
  voiceDistributions?: readonly string[],
): Distribution => {
  distribution = source;
  voiceSupported = voiceDistributions?.includes(source) ?? true;
  return source;
};

/** Native launch handlers need the same catalog before JS starts. */
export const distributionsFor = (feature: Feature): readonly Distribution[] =>
  catalog[feature];

export const isFeatureEnabled = (feature: Feature): boolean =>
  (feature !== "voiceCalls" || voiceSupported) &&
  distributionsFor(feature).includes(distribution);
