import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ConfigContext, ExpoConfig } from "expo/config";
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
  // The Capacitor shell's schemes, which the shipping app opens, and the app's own.
  scheme: ["linky", "nostr", "cashu", "nostrconnect"],
  orientation: "portrait",
  userInterfaceStyle: "automatic",
  ios: { bundleIdentifier: appId },
  android: { package: appId },
  web: { bundler: "metro", output: "single", name: "Linky" },
  plugins: [
    "expo-router",
    [
      "expo-camera",
      {
        cameraPermission:
          "Linky uses the camera to scan QR codes for contacts, Lightning, and Cashu flows, and to take the photos you send or use as your profile picture.",
        microphonePermission: false,
        recordAudioAndroid: false,
      },
    ],
    "expo-font",
    "expo-localization",
    "expo-secure-store",
    "expo-sqlite",
    "react-native-quick-crypto",
  ],
};

/** Linky's version and changelog, which the Vite app's package keeps until this app takes them over. */
const linkyRelease = (projectRoot: string) => {
  const linkyApp = join(projectRoot, "../linky-app");
  const manifest: unknown = JSON.parse(
    readFileSync(join(linkyApp, "package.json"), "utf8"),
  );
  if (
    typeof manifest !== "object" ||
    manifest === null ||
    !("version" in manifest) ||
    typeof manifest.version !== "string"
  )
    throw new Error("apps/linky-app/package.json names no version");
  return {
    version: manifest.version,
    extra: { changelog: readFileSync(join(linkyApp, "CHANGELOG.md"), "utf8") },
  };
};

export default ({ projectRoot }: ConfigContext): ExpoConfig => {
  const released = { ...config, ...linkyRelease(projectRoot) };
  return process.env.LINKY_NATIVE_SERVICES === "local"
    ? withCleartextTraffic(released)
    : released;
};
