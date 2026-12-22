import {
  installDistribution,
  type Distribution,
} from "@linky-fit/linky-core/platform/features";
import { sleep } from "@linky-fit/linky-core/utils/time";
import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

const readIOSDistribution = async (): Promise<Distribution> => {
  const installer = requireOptionalNativeModule<{ current(): Promise<string> }>(
    "LinkyDistribution",
  );
  if (!installer) return "unknown";
  const source = await Promise.race([
    installer.current().catch(() => null),
    sleep(2000),
  ]);
  switch (source) {
    case "appStore":
    case "testFlight":
    case "iosMarketplace":
    case "development":
      return source;
    default:
      return "unknown";
  }
};

/** A headless wake can precede UI boot. Await this before checking features there. */
export const distributionReady =
  Platform.OS === "android"
    ? Promise.resolve(installDistribution("android"))
    : readIOSDistribution().then(installDistribution);
