import type { ExpoConfig } from "expo/config";
import { withAndroidManifest, type ConfigPlugin } from "expo/config-plugins";

const appId = "fit.linky.expo.dev";

/** Android release builds refuse cleartext, which the local stack's ws://localhost relay needs. */
const withCleartextTraffic: ConfigPlugin = (config) =>
  withAndroidManifest(config, (modConfig) => {
    for (const application of modConfig.modResults.manifest.application ?? [])
      application.$["android:usesCleartextTraffic"] = "true";
    return modConfig;
  });

const config: ExpoConfig = {
  name: "Linky Expo Dev",
  slug: "linky",
  scheme: "linky",
  orientation: "portrait",
  userInterfaceStyle: "automatic",
  ios: { bundleIdentifier: appId },
  android: { package: appId },
  web: { bundler: "metro", output: "single", name: "Linky" },
  plugins: [
    "expo-router",
    "expo-font",
    "expo-localization",
    "expo-secure-store",
    "expo-sqlite",
    "react-native-quick-crypto",
  ],
};

export default (): ExpoConfig =>
  process.env.LINKY_NATIVE_SERVICES === "local"
    ? withCleartextTraffic(config)
    : config;
