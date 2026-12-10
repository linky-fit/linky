import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ConfigContext, ExpoConfig } from "expo/config";
import {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
  withInfoPlist,
  type ConfigPlugin,
} from "expo/config-plugins";

const isProductionVariant = process.env.APP_VARIANT === "production";
const appId = isProductionVariant ? "fit.linky.app" : "fit.linky.expo.dev";
// The Capacitor shell's native background, behind the web view while it loaded.
const launchBackground = "#0b1222";

/** Android release builds refuse cleartext, which the local stack's ws://localhost relay needs. */
const withCleartextTraffic: ConfigPlugin = (config) =>
  withAndroidManifest(config, (modConfig) => {
    for (const application of modConfig.modResults.manifest.application ?? [])
      application.$["android:usesCleartextTraffic"] = "true";
    return modConfig;
  });

const DATA_EXTRACTION_RULES = "linky_data_extraction_rules";

const excludeEveryDomain = [
  "root",
  "file",
  "database",
  "sharedpref",
  "external",
  "device_root",
  "device_file",
  "device_database",
  "device_sharedpref",
]
  .map((domain) => `    <exclude domain="${domain}" path="."/>`)
  .join("\n");

/** Rules that leave every file out, for Android 12 and later, where `allowBackup="false"` still lets a device-to-device transfer copy the app. */
const dataExtractionRules = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup>
${excludeEveryDomain}
  </cloud-backup>
  <device-transfer>
${excludeEveryDomain}
  </device-transfer>
</data-extraction-rules>
`;

/** A restored or transferred phone starts empty, so the user signs in with the recovery seed. */
const withoutBackups: ConfigPlugin = (config) =>
  withAndroidManifest(
    withDangerousMod(config, [
      "android",
      (modConfig) => {
        const directory = join(
          modConfig.modRequest.platformProjectRoot,
          "app/src/main/res/xml",
        );
        mkdirSync(directory, { recursive: true });
        writeFileSync(
          join(directory, `${DATA_EXTRACTION_RULES}.xml`),
          dataExtractionRules,
        );
        return modConfig;
      },
    ]),
    (modConfig) => {
      for (const application of modConfig.modResults.manifest.application ??
        []) {
        application.$["android:fullBackupContent"] = "false";
        application.$["android:dataExtractionRules"] =
          `@xml/${DATA_EXTRACTION_RULES}`;
      }
      return modConfig;
    },
  );

// Attributes the plugin types do not list, so they are not object literals at the use site.
const BLUETOOTH_SCAN = {
  "android:name": "android.permission.BLUETOOTH_SCAN",
  "android:usesPermissionFlags": "neverForLocation",
  "tools:targetApi": "s",
};
const BEACON_SERVICE = {
  "android:name": "fit.linky.beacon.BeaconService",
  "android:exported": "false",
  "android:foregroundServiceType": "connectedDevice",
  "tools:targetApi": "s",
} as const;

/** What the Capacitor shell declares for the beacon (modules/beacon), and nothing more: Bluetooth without location, its foreground service and the trade notifications. */
const withBeacon: ConfigPlugin = (config) =>
  withInfoPlist(
    withAndroidManifest(config, (modConfig) => {
      const manifest = modConfig.modResults.manifest;
      const permissions = [
        "android.permission.POST_NOTIFICATIONS",
        "android.permission.BLUETOOTH_ADVERTISE",
        "android.permission.BLUETOOTH_CONNECT",
        "android.permission.FOREGROUND_SERVICE",
        "android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE",
        "android.permission.WAKE_LOCK",
      ];
      manifest["uses-permission"] = [
        ...(manifest["uses-permission"] ?? []).filter(
          ({ $ }) =>
            !permissions.includes($["android:name"]) &&
            $["android:name"] !== BLUETOOTH_SCAN["android:name"],
        ),
        { $: BLUETOOTH_SCAN },
        ...permissions.map((name) => ({ $: { "android:name": name } })),
      ];
      manifest["uses-feature"] = [
        ...(manifest["uses-feature"] ?? []).filter(
          ({ $ }) => $["android:name"] !== "android.hardware.bluetooth_le",
        ),
        {
          $: {
            "android:name": "android.hardware.bluetooth_le",
            "android:required": "false",
          },
        },
      ];
      const application = AndroidConfig.Manifest.getMainApplicationOrThrow(
        modConfig.modResults,
      );
      application.service = [
        ...(application.service ?? []).filter(
          ({ $ }) => $["android:name"] !== BEACON_SERVICE["android:name"],
        ),
        { $: BEACON_SERVICE },
      ];
      return modConfig;
    }),
    (modConfig) => {
      modConfig.modResults.NSBluetoothAlwaysUsageDescription =
        "Linky uses Bluetooth to let mutual contacts nearby see each other, and to show nearby Linky users you can add.";
      const modes = modConfig.modResults.UIBackgroundModes ?? [];
      modConfig.modResults.UIBackgroundModes = [
        ...modes,
        ...["bluetooth-central", "bluetooth-peripheral"].filter(
          (mode) => !modes.includes(mode),
        ),
      ];
      return modConfig;
    },
  );

const config: ExpoConfig = {
  name: isProductionVariant ? "Linky" : "Linky Expo Dev",
  slug: "linky",
  // The Capacitor shell's schemes, which the shipping app opens, and the app's own.
  scheme: ["linky", "nostr", "cashu", "nostrconnect"],
  orientation: "portrait",
  userInterfaceStyle: "automatic",
  // The Capacitor shell's icons: the iOS one, and Android's adaptive foreground on its white background.
  icon: "./assets/icon.png",
  ios: {
    bundleIdentifier: appId,
    // Standard algorithms need Apple's export documentation only in France, where Linky is not on sale; selling there makes this true with an ITSEncryptionExportComplianceCode.
    config: { usesNonExemptEncryption: false },
    // As the Capacitor shell: `orientation: "portrait"` alone also allows upside down on iOS.
    infoPlist: {
      UISupportedInterfaceOrientations: ["UIInterfaceOrientationPortrait"],
    },
  },
  android: {
    package: appId,
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-icon.png",
      backgroundColor: "#FFFFFF",
    },
    allowBackup: false,
    // EAS can hand in another project's config as a file secret.
    googleServicesFile:
      process.env.GOOGLE_SERVICES_JSON ?? "./google-services.json",
    // expo-sensors declares it for the pedometer; the app reads only the accelerometer.
    blockedPermissions: ["android.permission.ACTIVITY_RECOGNITION"],
  },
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
    [
      "expo-splash-screen",
      {
        image: "./assets/adaptive-icon.png",
        imageWidth: 200,
        backgroundColor: launchBackground,
      },
    ],
    "expo-localization",
    ["expo-secure-store", { configureAndroidBackup: false }],
    "expo-sqlite",
    // The accelerometer needs no permission; the plugin's default would declare motion access.
    ["expo-sensors", { motionPermission: false }],
    "react-native-quick-crypto",
    // The push service names this channel in every push; nativePush.native.ts creates it.
    ["expo-notifications", { defaultChannel: "linky_messages" }],
    "expo-updates",
  ],
  runtimeVersion: {
    policy: "fingerprint",
  },
  // Our xprem server; it stores the signatures `bun run ota` makes with keys/private-key.pem and holds no key itself.
  updates: {
    url: "https://ota.linky.fit/manifest",
    codeSigningCertificate: "./certs/certificate.pem",
    codeSigningMetadata: {
      keyid: "main",
      alg: "rsa-v1_5-sha256",
    },
    // expo-updates sends only the headers a build declares; EAS sets the channel itself only for u.expo.dev.
    requestHeaders: {
      "expo-app-id": "fc86886c-fd6f-440a-bbd2-8ffb104d938b",
      "expo-channel-name": process.env.RELEASE_CHANNEL || "development",
      "xprem-branch": "",
    },
  },
  owner: "qplatby",
  extra: { eas: { projectId: "4343b9b1-231e-47d8-93d2-61fc8b74c0c7" } },
};

const shortCommit = (value: string | undefined): string | null => {
  const trimmed = value?.trim() ?? "";
  return /^[0-9a-f]{7,40}$/i.test(trimmed) ? trimmed.slice(0, 7) : null;
};

/** The commit the build is made from: Vercel's, CI's, or this checkout's. */
const buildCommit = (projectRoot: string): string => {
  const fromEnv = shortCommit(
    process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GIT_COMMIT_SHA,
  );
  if (fromEnv !== null) return fromEnv;
  try {
    return (
      shortCommit(
        execFileSync("git", ["rev-parse", "HEAD"], {
          cwd: projectRoot,
          stdio: ["ignore", "pipe", "ignore"],
        }).toString(),
      ) ?? ""
    );
  } catch {
    return "";
  }
};

/** Linky's version, changelog and commit, which the settings and the boot diagnostics show. */
const linkyRelease = (projectRoot: string) => {
  const manifest: unknown = JSON.parse(
    readFileSync(join(projectRoot, "package.json"), "utf8"),
  );
  if (
    typeof manifest !== "object" ||
    manifest === null ||
    !("version" in manifest) ||
    typeof manifest.version !== "string"
  )
    throw new Error("apps/linky/package.json names no version");
  return {
    version: manifest.version,
    extra: {
      changelog: readFileSync(join(projectRoot, "CHANGELOG.md"), "utf8"),
      commit: buildCommit(projectRoot),
    },
  };
};

export default ({ projectRoot }: ConfigContext): ExpoConfig => {
  const { version, extra } = linkyRelease(projectRoot);
  const released = withBeacon(
    withoutBackups({
      ...config,
      version,
      extra: { ...config.extra, ...extra },
    }),
  );
  return process.env.LINKY_NATIVE_SERVICES === "local"
    ? withCleartextTraffic(released)
    : released;
};
