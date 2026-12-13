import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ConfigContext, ExpoConfig } from "expo/config";
import {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
  withEntitlementsPlist,
  withInfoPlist,
  withXcodeProject,
  type ConfigPlugin,
} from "expo/config-plugins";

const isProd = process.env.APP_VARIANT === "production";
const appId = isProd ? "fit.linky.app" : "fit.linky.expo.dev";
const appGroup = `group.${appId}`;
const NOTIF_SVC = "LinkyNotificationService";
const notifSvcId = `${appId}.NotificationService`;
const DATA_RULES = "linky_data_extraction_rules";
const NDEF = "android.nfc.action.NDEF_DISCOVERED";

const excludeDomains = [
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
  .map((d) => `    <exclude domain="${d}" path="."/>`)
  .join("\n");

const dataExtractionRules = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup>\n${excludeDomains}\n  </cloud-backup>
  <device-transfer>\n${excludeDomains}\n  </device-transfer>
</data-extraction-rules>\n`;

const plistWrap = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">\n<dict>\n${body}\n</dict>\n</plist>\n`;

const notifInfoPlist = (version: string, build: string) =>
  plistWrap(`  <key>CFBundleDevelopmentRegion</key><string>$(DEVELOPMENT_LANGUAGE)</string>
  <key>CFBundleDisplayName</key><string>${NOTIF_SVC}</string>
  <key>CFBundleExecutable</key><string>$(EXECUTABLE_NAME)</string>
  <key>CFBundleIdentifier</key><string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>$(PRODUCT_NAME)</string>
  <key>CFBundlePackageType</key><string>$(PRODUCT_BUNDLE_PACKAGE_TYPE)</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleVersion</key><string>${build}</string>
  <key>LinkyAppGroup</key><string>${appGroup}</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>NSExtension</key><dict>
    <key>NSExtensionPointIdentifier</key><string>com.apple.usernotifications.service</string>
    <key>NSExtensionPrincipalClass</key><string>$(PRODUCT_MODULE_NAME).NotificationService</string>
  </dict>`);

const notifEntitlements = plistWrap(
  `  <key>com.apple.security.application-groups</key><array><string>${appGroup}</string></array>`,
);

const upsertByAndroidName = <
  T extends { readonly $: { readonly "android:name": string } },
>(
  list: ReadonlyArray<T> | undefined,
  items: ReadonlyArray<T>,
): T[] => {
  const names = new Set(items.map((i) => i.$["android:name"]));
  return [
    ...(list ?? []).filter((i) => !names.has(i.$["android:name"])),
    ...items,
  ];
};

const addUnique = (list: unknown, values: ReadonlyArray<string>): string[] => {
  const cur = Array.isArray(list)
    ? list.filter((v): v is string => typeof v === "string")
    : [];
  return [...cur, ...values.filter((v) => !cur.includes(v))];
};

// Attributes the plugin types omit, kept out of inline object literals.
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

const withAndroidMods: ConfigPlugin = (config) =>
  withAndroidManifest(
    withDangerousMod(config, [
      "android",
      (mod) => {
        const dir = join(
          mod.modRequest.platformProjectRoot,
          "app/src/main/res/xml",
        );
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, `${DATA_RULES}.xml`), dataExtractionRules);
        return mod;
      },
    ]),
    (mod) => {
      const manifest = mod.modResults.manifest;
      for (const app of manifest.application ?? []) {
        app.$["android:fullBackupContent"] = "false";
        app.$["android:dataExtractionRules"] = `@xml/${DATA_RULES}`;
        if (process.env.LINKY_NATIVE_SERVICES === "local")
          app.$["android:usesCleartextTraffic"] = "true";
      }
      const perms = [
        "android.permission.POST_NOTIFICATIONS",
        "android.permission.BLUETOOTH_ADVERTISE",
        "android.permission.BLUETOOTH_CONNECT",
        "android.permission.FOREGROUND_SERVICE",
        "android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE",
        "android.permission.WAKE_LOCK",
        "android.permission.NFC",
      ];
      manifest["uses-permission"] = upsertByAndroidName(
        manifest["uses-permission"],
        [
          { $: BLUETOOTH_SCAN },
          ...perms.map((name) => ({ $: { "android:name": name } })),
        ],
      );
      manifest["uses-feature"] = upsertByAndroidName(manifest["uses-feature"], [
        {
          $: {
            "android:name": "android.hardware.bluetooth_le",
            "android:required": "false",
          },
        },
        {
          $: {
            "android:name": "android.hardware.nfc",
            "android:required": "false",
          },
        },
      ]);
      const app = AndroidConfig.Manifest.getMainApplicationOrThrow(
        mod.modResults,
      );
      app.service = upsertByAndroidName(app.service, [{ $: BEACON_SERVICE }]);
      const activity = AndroidConfig.Manifest.getMainActivityOrThrow(
        mod.modResults,
      );
      activity["intent-filter"] = [
        ...(activity["intent-filter"] ?? []).filter(
          (f) => !f.action?.some(({ $ }) => $["android:name"] === NDEF),
        ),
        ...[
          { "android:scheme": "nostr" },
          { "android:scheme": "cashu" },
          { "android:mimeType": "text/plain" },
        ].map((data) => ({
          action: [{ $: { "android:name": NDEF } }],
          category: [
            { $: { "android:name": "android.intent.category.DEFAULT" } },
          ],
          data: [{ $: data }],
        })),
      ];
      return mod;
    },
  );

const withIosMods: ConfigPlugin = (config) =>
  withXcodeProject(
    withDangerousMod(
      withInfoPlist(
        withEntitlementsPlist(config, (mod) => {
          mod.modResults["com.apple.developer.nfc.readersession.formats"] = [
            "TAG",
          ];
          mod.modResults["com.apple.security.application-groups"] = [appGroup];
          mod.modResults[
            "com.apple.developer.usernotifications.communication"
          ] = true;
          return mod;
        }),
        (mod) => {
          mod.modResults.NSBluetoothAlwaysUsageDescription =
            "Linky uses Bluetooth to let mutual contacts nearby see each other, and to show nearby Linky users you can add.";
          mod.modResults.NFCReaderUsageDescription =
            "Linky uses NFC to write contact and Cashu token links to NDEF tags.";
          mod.modResults.UIBackgroundModes = addUnique(
            mod.modResults.UIBackgroundModes,
            ["bluetooth-central", "bluetooth-peripheral"],
          );
          mod.modResults.NSUserActivityTypes = addUnique(
            mod.modResults.NSUserActivityTypes,
            ["INSendMessageIntent"],
          );
          return mod;
        },
      ),
      [
        "ios",
        (mod) => {
          const { projectRoot, platformProjectRoot } = mod.modRequest;
          const dir = join(platformProjectRoot, NOTIF_SVC);
          mkdirSync(dir, { recursive: true });
          copyFileSync(
            join(projectRoot, "notificationService/NotificationService.swift"),
            join(dir, "NotificationService.swift"),
          );
          writeFileSync(
            join(dir, "Info.plist"),
            notifInfoPlist(mod.version ?? "1.0.0", mod.ios?.buildNumber ?? "1"),
          );
          writeFileSync(
            join(dir, `${NOTIF_SVC}.entitlements`),
            notifEntitlements,
          );
          execFileSync(
            "bun",
            [
              join(projectRoot, "scripts/buildNotificationService.ts"),
              join(dir, "pushedNotification.js"),
            ],
            { stdio: "inherit" },
          );
          return mod;
        },
      ],
    ),
    (mod) => {
      const p = mod.modResults;
      if (p.pbxTargetByName(NOTIF_SVC)) return mod;
      const objects = p.hash.project.objects;
      objects.PBXTargetDependency ??= {};
      objects.PBXContainerItemProxy ??= {};
      const group = p.addPbxGroup(
        [
          "NotificationService.swift",
          "Info.plist",
          `${NOTIF_SVC}.entitlements`,
          "pushedNotification.js",
        ],
        NOTIF_SVC,
        NOTIF_SVC,
      );
      p.addToPbxGroup(group.uuid, p.getFirstProject().firstProject.mainGroup);
      const target = p.addTarget(
        NOTIF_SVC,
        "app_extension",
        NOTIF_SVC,
        notifSvcId,
      );
      p.addBuildPhase(
        ["NotificationService.swift"],
        "PBXSourcesBuildPhase",
        "Sources",
        target.uuid,
      );
      p.addBuildPhase(
        ["pushedNotification.js"],
        "PBXResourcesBuildPhase",
        "Resources",
        target.uuid,
      );
      p.addBuildPhase([], "PBXFrameworksBuildPhase", "Frameworks", target.uuid);
      const prop = p.getBuildProperty.bind(p);
      const settings = {
        CLANG_ENABLE_MODULES: "YES",
        CODE_SIGN_ENTITLEMENTS: `${NOTIF_SVC}/${NOTIF_SVC}.entitlements`,
        CODE_SIGN_STYLE: "Automatic",
        INFOPLIST_FILE: `${NOTIF_SVC}/Info.plist`,
        IPHONEOS_DEPLOYMENT_TARGET:
          prop("IPHONEOS_DEPLOYMENT_TARGET") ?? "15.1",
        SWIFT_VERSION: "5.0",
        TARGETED_DEVICE_FAMILY: prop("TARGETED_DEVICE_FAMILY") ?? '"1,2"',
        ...(prop("DEVELOPMENT_TEAM")
          ? { DEVELOPMENT_TEAM: prop("DEVELOPMENT_TEAM") }
          : {}),
      };
      const configurations = p.pbxXCBuildConfigurationSection();
      for (const key of Object.keys(configurations)) {
        const buildSettings = configurations[key]?.buildSettings;
        if (buildSettings?.PRODUCT_NAME === `"${NOTIF_SVC}"`)
          Object.assign(buildSettings, settings);
      }
      return mod;
    },
  );

const baseConfig: ExpoConfig = {
  name: isProd ? "Linky" : "Linky Expo Dev",
  slug: "linky",
  scheme: ["linky", "nostr", "cashu", "nostrconnect"],
  orientation: "portrait",
  userInterfaceStyle: "automatic",
  icon: "./assets/icon.png",
  ios: {
    bundleIdentifier: appId,
    config: { usesNonExemptEncryption: false },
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
    googleServicesFile:
      process.env.GOOGLE_SERVICES_JSON ?? "./google-services.json",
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
        backgroundColor: "#0b1222",
      },
    ],
    "expo-localization",
    ["expo-secure-store", { configureAndroidBackup: false }],
    "expo-sqlite",
    ["expo-sensors", { motionPermission: false }],
    "react-native-quick-crypto",
    ["expo-notifications", { defaultChannel: "linky_messages" }],
    "expo-updates",
  ],
  runtimeVersion: { policy: "fingerprint" },
  updates: {
    url: "https://ota.linky.fit/manifest",
    codeSigningCertificate: "./certs/certificate.pem",
    codeSigningMetadata: { keyid: "main", alg: "rsa-v1_5-sha256" },
    requestHeaders: {
      "expo-app-id": "fc86886c-fd6f-440a-bbd2-8ffb104d938b",
      "expo-channel-name": process.env.RELEASE_CHANNEL || "development",
      "xprem-branch": "",
    },
  },
  owner: "qplatby",
  extra: {
    eas: {
      projectId: "4343b9b1-231e-47d8-93d2-61fc8b74c0c7",
      build: {
        experimental: {
          ios: {
            appExtensions: [
              {
                targetName: NOTIF_SVC,
                bundleIdentifier: notifSvcId,
                entitlements: {
                  "com.apple.security.application-groups": [appGroup],
                },
              },
            ],
          },
        },
      },
    },
  },
};

const shortCommit = (v: string | undefined): string | null => {
  const t = v?.trim() ?? "";
  return /^[0-9a-f]{7,40}$/i.test(t) ? t.slice(0, 7) : null;
};

const buildCommit = (cwd: string): string => {
  const env = shortCommit(
    process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GIT_COMMIT_SHA,
  );
  if (env !== null) return env;
  try {
    return (
      shortCommit(
        execFileSync("git", ["rev-parse", "HEAD"], {
          cwd,
          stdio: ["ignore", "pipe", "ignore"],
        }).toString(),
      ) ?? ""
    );
  } catch {
    return "";
  }
};

export default ({ projectRoot }: ConfigContext): ExpoConfig => {
  const pkg: unknown = JSON.parse(
    readFileSync(join(projectRoot, "package.json"), "utf8"),
  );
  if (
    typeof pkg !== "object" ||
    pkg === null ||
    !("version" in pkg) ||
    typeof pkg.version !== "string"
  )
    throw new Error("apps/linky/package.json names no version");
  return withIosMods(
    withAndroidMods({
      ...baseConfig,
      version: pkg.version,
      extra: {
        ...baseConfig.extra,
        changelog: readFileSync(join(projectRoot, "CHANGELOG.md"), "utf8"),
        commit: buildCommit(projectRoot),
      },
    }),
  );
};
