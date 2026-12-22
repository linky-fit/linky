import { installDistribution } from "@linky-fit/linky-core/platform/features";

export const distributionReady = Promise.resolve(installDistribution("web"));
