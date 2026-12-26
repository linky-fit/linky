import { distributionsFor } from "@linky-fit/linky-core/platform/features";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { ConfigContext, ExpoConfig } from "expo/config";
import {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
  withEntitlementsPlist,
  withExpoPlist,
  withInfoPlist,
  withPodfileProperties,
  withXcodeProject,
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
      const androidPermissions = [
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
            !androidPermissions.includes($["android:name"]) &&
            $["android:name"] !== BLUETOOTH_SCAN["android:name"],
        ),
        { $: BLUETOOTH_SCAN },
        ...androidPermissions.map((name) => ({ $: { "android:name": name } })),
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
        permissions.en.NSBluetoothAlwaysUsageDescription;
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

const NDEF_DISCOVERED = "android.nfc.action.NDEF_DISCOVERED";

const permissions = {
  en: {
    NSCameraUsageDescription:
      "Linky uses your camera to scan QR codes for payments and contacts and take photos for conversations, listings and your profile.",
    NSBluetoothAlwaysUsageDescription:
      "Linky uses Bluetooth to find people nearby. With Beacon on and Linky open, anyone scanning nearby can see your public key and add you.",
    NFCReaderUsageDescription:
      "Linky reads profiles and Cashu tokens from NFC cards and stickers. You can also write your profile or a Cashu token to a tag.",
  },
  cs: {
    NSCameraUsageDescription:
      "Linky používá fotoaparát ke skenování QR kódů pro platby a kontakty a k focení do konverzací, inzerátů a na profil.",
    NSBluetoothAlwaysUsageDescription:
      "Linky přes Bluetooth vyhledává lidi poblíž. Když máš zapnutý maják a otevřené Linky, kdokoli v okolí může při vyhledávání vidět tvůj veřejný klíč a přidat si tě.",
    NFCReaderUsageDescription:
      "Linky čte profily a Cashu tokeny z NFC karet a nálepek. Na NFC štítek můžeš také zapsat svůj profil nebo Cashu token.",
  },
  sk: {
    NSCameraUsageDescription:
      "Linky používa fotoaparát na skenovanie QR kódov pre platby a kontakty a na fotenie do konverzácií, inzerátov a na profil.",
    NSBluetoothAlwaysUsageDescription:
      "Linky cez Bluetooth vyhľadáva ľudí v okolí. Keď máš zapnutý maják a otvorené Linky, ktokoľvek v okolí môže pri vyhľadávaní vidieť tvoj verejný kľúč a pridať si ťa.",
    NFCReaderUsageDescription:
      "Linky číta profily a Cashu tokeny z NFC kariet a nálepiek. Na NFC štítok môžeš tiež zapísať svoj profil alebo Cashu token.",
  },
  de: {
    NSCameraUsageDescription:
      "Linky nutzt die Kamera, um QR-Codes für Zahlungen und Kontakte zu scannen und Fotos für Unterhaltungen, Anzeigen und dein Profil aufzunehmen.",
    NSBluetoothAlwaysUsageDescription:
      "Linky findet über Bluetooth Menschen in der Nähe. Wenn der Beacon aktiv und Linky geöffnet ist, kann jeder in der Nähe beim Scannen deinen öffentlichen Schlüssel sehen und dich hinzufügen.",
    NFCReaderUsageDescription:
      "Linky liest Profile und Cashu-Token von NFC-Karten und Aufklebern. Du kannst auch dein Profil oder einen Cashu-Token auf einen NFC-Tag schreiben.",
  },
  pt: {
    NSCameraUsageDescription:
      "O Linky usa a câmera para ler códigos QR de pagamentos e contatos e tirar fotos para conversas, anúncios e seu perfil.",
    NSBluetoothAlwaysUsageDescription:
      "O Linky usa o Bluetooth para encontrar pessoas próximas. Com o Beacon ativado e o Linky aberto, qualquer pessoa que fizer uma busca por perto pode ver sua chave pública e adicionar você.",
    NFCReaderUsageDescription:
      "O Linky lê perfis e tokens Cashu de cartões e adesivos NFC. Você também pode gravar seu perfil ou um token Cashu em uma etiqueta NFC.",
  },
};

/** NFC for modules/nfc: reading and writing profile and Cashu token links. */
const withNfc: ConfigPlugin = (config) =>
  withEntitlementsPlist(
    withInfoPlist(
      withAndroidManifest(config, (modConfig) => {
        const manifest = modConfig.modResults.manifest;
        manifest["uses-permission"] = [
          ...(manifest["uses-permission"] ?? []).filter(
            ({ $ }) => $["android:name"] !== "android.permission.NFC",
          ),
          { $: { "android:name": "android.permission.NFC" } },
        ];
        manifest["uses-feature"] = [
          ...(manifest["uses-feature"] ?? []).filter(
            ({ $ }) => $["android:name"] !== "android.hardware.nfc",
          ),
          {
            $: {
              "android:name": "android.hardware.nfc",
              "android:required": "false",
            },
          },
        ];
        // Expo's `android.intentFilters` prefixes every action with `android.intent.action.`.
        const activity = AndroidConfig.Manifest.getMainActivityOrThrow(
          modConfig.modResults,
        );
        activity["intent-filter"] = [
          ...(activity["intent-filter"] ?? []).filter(
            (filter) =>
              !filter.action?.some(
                ({ $ }) => $["android:name"] === NDEF_DISCOVERED,
              ),
          ),
          ...[
            {
              "android:scheme": "https",
              "android:host": "linky.fit",
              "android:pathPrefix": "/p/npub1",
            },
            { "android:scheme": "nostr" },
            { "android:scheme": "cashu" },
            { "android:mimeType": "text/plain" },
          ].map((data) => ({
            action: [{ $: { "android:name": NDEF_DISCOVERED } }],
            category: [
              { $: { "android:name": "android.intent.category.DEFAULT" } },
            ],
            data: [{ $: data }],
          })),
        ];
        return modConfig;
      }),
      (modConfig) => {
        modConfig.modResults.NFCReaderUsageDescription =
          permissions.en.NFCReaderUsageDescription;
        return modConfig;
      },
    ),
    (modConfig) => {
      modConfig.modResults["com.apple.developer.nfc.readersession.formats"] = [
        "TAG",
      ];
      return modConfig;
    },
  );

/** libsecp256k1 for modules/schnorr on iOS; Gradle takes Android's from Maven. */
const withSecp256k1: ConfigPlugin = (config) =>
  withPodfileProperties(config, (modConfig) => {
    modConfig.modResults["apple.extraPods"] = JSON.stringify([
      {
        name: "secp256k1",
        podspec: "../modules/schnorr/secp256k1.podspec",
      },
    ]);
    return modConfig;
  });

const shareTypes = ["image/*", "application/pdf"];
const withAndroidSharing: ConfigPlugin = (config) =>
  withAndroidManifest(
    withDangerousMod(config, [
      "android",
      (mod) => {
        const directory = join(
          mod.modRequest.platformProjectRoot,
          "app/src/main/res/xml",
        );
        mkdirSync(directory, { recursive: true });
        writeFileSync(
          join(directory, "linky_shortcuts.xml"),
          `<shortcuts xmlns:android="http://schemas.android.com/apk/res/android">
  <share-target android:targetClass="${appId}.MainActivity">
    ${["text/plain", ...shareTypes].map((type) => `<data android:mimeType="${type}"/>`).join("\n    ")}
    <category android:name="fit.linky.SHARE"/>
  </share-target>
</shortcuts>`,
        );
        return mod;
      },
    ]),
    (mod) => {
      const activity = AndroidConfig.Manifest.getMainActivityOrThrow(
        mod.modResults,
      );
      AndroidConfig.Manifest.addMetaDataItemToMainApplication(
        activity,
        "android.app.shortcuts",
        "@xml/linky_shortcuts",
        "resource",
      );
      return mod;
    },
  );

const SHARE_EXTENSION = "LinkyShare";
const shareExtensionId = `${appId}.Share`;
const NOTIFICATION_SERVICE = "LinkyNotificationService";
// src/push/notificationContextFile.native.ts names the group the same way.
const appGroup = `group.${appId}`;
const notificationServiceId = `${appId}.NotificationService`;

const extensionInfoPlist = (version: string, build: string, share: boolean) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>$(DEVELOPMENT_LANGUAGE)</string>
  <key>CFBundleDisplayName</key><string>${share ? "Linky" : NOTIFICATION_SERVICE}</string>
  <key>CFBundleExecutable</key><string>$(EXECUTABLE_NAME)</string>
  <key>CFBundleIdentifier</key><string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>$(PRODUCT_NAME)</string>
  <key>CFBundlePackageType</key><string>$(PRODUCT_BUNDLE_PACKAGE_TYPE)</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleVersion</key><string>${build}</string>
  <key>LinkyAppGroup</key><string>${appGroup}</string>
  <key>NSAppTransportSecurity</key>
  <dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>NSExtension</key>
  <dict>
    ${
      share
        ? `<key>NSExtensionPointIdentifier</key><string>com.apple.share-services</string>
    <key>NSExtensionPrincipalClass</key><string>$(PRODUCT_MODULE_NAME).ShareViewController</string>
    <key>NSExtensionAttributes</key>
    <dict>
      <key>IntentsSupported</key>
      <array><string>INSendMessageIntent</string></array>
      <key>NSExtensionActivationRule</key>
      <string>SUBQUERY(extensionItems, $item, SUBQUERY($item.attachments, $file, ANY $file.registeredTypeIdentifiers UTI-CONFORMS-TO "public.image" OR ANY $file.registeredTypeIdentifiers UTI-CONFORMS-TO "com.adobe.pdf" OR ANY $file.registeredTypeIdentifiers UTI-CONFORMS-TO "public.plain-text" OR ANY $file.registeredTypeIdentifiers UTI-CONFORMS-TO "public.url").@count == $item.attachments.@count).@count == extensionItems.@count</string>
    </dict>`
        : `<key>NSExtensionPointIdentifier</key><string>com.apple.usernotifications.service</string>
    <key>NSExtensionPrincipalClass</key><string>$(PRODUCT_MODULE_NAME).NotificationService</string>`
    }
  </dict>
</dict>
</plist>
`;

const extensionEntitlements = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.application-groups</key>
  <array><string>${appGroup}</string></array>
</dict>
</plist>
`;

const extensions = [
  {
    name: NOTIFICATION_SERVICE,
    id: notificationServiceId,
    source: "notificationService/NotificationService.swift",
    script: "pushedNotification.js",
    entry: "src/push/notificationService/entry.ts",
  },
  {
    name: SHARE_EXTENSION,
    id: shareExtensionId,
    source: "shareExtension/ShareViewController.swift",
    script: "share.js",
    entry: "src/sharing/entry.ts",
  },
];

const withExtensionFiles: ConfigPlugin = (config) =>
  withDangerousMod(config, [
    "ios",
    (modConfig) => {
      const { projectRoot, platformProjectRoot } = modConfig.modRequest;
      for (const { name, source, script, entry } of extensions) {
        const directory = join(platformProjectRoot, name);
        mkdirSync(directory, { recursive: true });
        copyFileSync(
          join(projectRoot, "modules/sharing/ios/ShareContext.swift"),
          join(directory, `${name}Context.swift`),
        );
        copyFileSync(
          join(projectRoot, source),
          join(directory, basename(source)),
        );
        writeFileSync(
          join(directory, "Info.plist"),
          extensionInfoPlist(
            modConfig.version ?? "1.0.0",
            modConfig.ios?.buildNumber ?? "1",
            name === SHARE_EXTENSION,
          ),
        );
        writeFileSync(
          join(directory, `${name}.entitlements`),
          extensionEntitlements,
        );
        execFileSync(
          "bun",
          [
            join(projectRoot, "scripts/buildExtension.ts"),
            join(projectRoot, entry),
            join(directory, script),
          ],
          { stdio: "inherit" },
        );
      }
      return modConfig;
    },
  ]);

/** Adds the extension's target, embedded in the app and built with its deployment target and team. */
const withExtensionTargets: ConfigPlugin = (config) =>
  withXcodeProject(config, (modConfig) => {
    const project = modConfig.modResults;
    for (const { name, id, source, script } of extensions) {
      if (project.pbxTargetByName(name)) continue;
      // The xcode package adds the embedding dependency only into sections that exist.
      const objects = project.hash.project.objects;
      objects.PBXTargetDependency ??= {};
      objects.PBXContainerItemProxy ??= {};

      const sources = [basename(source), `${name}Context.swift`];
      const group = project.addPbxGroup([...sources, script], name, name);
      project.addToPbxGroup(
        group.uuid,
        project.getFirstProject().firstProject.mainGroup,
      );
      const target = project.addTarget(name, "app_extension", name, id);
      project.addBuildPhase(
        sources,
        "PBXSourcesBuildPhase",
        "Sources",
        target.uuid,
      );
      project.addBuildPhase(
        [script],
        "PBXResourcesBuildPhase",
        "Resources",
        target.uuid,
      );
      project.addBuildPhase(
        [],
        "PBXFrameworksBuildPhase",
        "Frameworks",
        target.uuid,
      );

      const appSettings = project.getBuildProperty.bind(project);
      const extensionSettings = {
        CLANG_ENABLE_MODULES: "YES",
        CODE_SIGN_ENTITLEMENTS: `${name}/${name}.entitlements`,
        CODE_SIGN_STYLE: "Automatic",
        INFOPLIST_FILE: `${name}/Info.plist`,
        IPHONEOS_DEPLOYMENT_TARGET:
          appSettings("IPHONEOS_DEPLOYMENT_TARGET") ?? "15.1",
        SWIFT_VERSION: "5.0",
        TARGETED_DEVICE_FAMILY:
          appSettings("TARGETED_DEVICE_FAMILY") ?? '"1,2"',
        ...(appSettings("DEVELOPMENT_TEAM")
          ? { DEVELOPMENT_TEAM: appSettings("DEVELOPMENT_TEAM") }
          : {}),
      };
      const configurations = project.pbxXCBuildConfigurationSection();
      for (const key of Object.keys(configurations)) {
        const buildSettings = configurations[key]?.buildSettings;
        if (buildSettings?.PRODUCT_NAME === `"${name}"`)
          Object.assign(buildSettings, extensionSettings);
      }
    }
    return modConfig;
  });

/** Both extensions use the active identity's Keychain item and the App Group. */
const withExtensions: ConfigPlugin = (config) =>
  withExtensionTargets(
    withExtensionFiles(
      withInfoPlist(
        withEntitlementsPlist(
          {
            ...config,
            extra: {
              ...config.extra,
              eas: {
                ...config.extra?.eas,
                build: {
                  experimental: {
                    ios: {
                      appExtensions: extensions.map(({ name, id }) => ({
                        targetName: name,
                        bundleIdentifier: id,
                        entitlements: {
                          "com.apple.security.application-groups": [appGroup],
                        },
                      })),
                    },
                  },
                },
              },
            },
          },
          (modConfig) => {
            modConfig.modResults["com.apple.security.application-groups"] = [
              appGroup,
            ];
            modConfig.modResults[
              "com.apple.developer.usernotifications.communication"
            ] = true;
            return modConfig;
          },
        ),
        (modConfig) => {
          const declared = modConfig.modResults.NSUserActivityTypes;
          const types = Array.isArray(declared) ? declared : [];
          modConfig.modResults.NSUserActivityTypes = types.includes(
            "INSendMessageIntent",
          )
            ? types
            : [...types, "INSendMessageIntent"];
          return modConfig;
        },
      ),
    ),
  );

const config: ExpoConfig = {
  name: isProductionVariant ? "Linky" : "Linky Expo Dev",
  slug: "linky",
  // The Capacitor shell's schemes, which the shipping app opens, and the app's own.
  scheme: ["linky", "nostr", "cashu", "nostrconnect"],
  locales: Object.fromEntries(
    Object.entries(permissions).map(([lang, ios]) => [lang, { ios }]),
  ),
  orientation: "portrait",
  userInterfaceStyle: "automatic",
  // The Capacitor shell's icons: the iOS one, and Android's adaptive foreground on its white background.
  icon: "./assets/icon.png",
  ios: {
    bundleIdentifier: appId,
    associatedDomains: ["applinks:linky.fit"],
    // Standard algorithms need Apple's export documentation only in France, where Linky is not on sale; selling there makes this true with an ITSEncryptionExportComplianceCode.
    config: { usesNonExemptEncryption: false },
    // As the Capacitor shell: `orientation: "portrait"` alone also allows upside down on iOS.
    infoPlist: {
      UISupportedInterfaceOrientations: ["UIInterfaceOrientationPortrait"],
      ...(!isProductionVariant && {
        LinkyVoiceDistributions: [...distributionsFor("voiceCalls")],
        UIBackgroundModes: ["audio", "voip"],
      }),
    },
  },
  android: {
    package: appId,
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-icon.png",
      backgroundColor: "#FFFFFF",
    },
    allowBackup: false,
    intentFilters: [
      {
        action: "SEND",
        category: ["DEFAULT"],
        data: ["text/plain", ...shareTypes].map((mimeType) => ({ mimeType })),
      },
      {
        action: "SEND_MULTIPLE",
        category: ["DEFAULT"],
        data: shareTypes.map((mimeType) => ({ mimeType })),
      },
    ],
    // EAS can hand in another project's config as a file secret.
    googleServicesFile:
      process.env.GOOGLE_SERVICES_JSON ?? "./google-services.json",
    blockedPermissions: [
      "android.permission.ACTIVITY_RECOGNITION",
      "android.permission.READ_EXTERNAL_STORAGE",
      "android.permission.USE_BIOMETRIC",
      "android.permission.USE_FINGERPRINT",
      "com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE",
      ...(isProductionVariant
        ? ["android.permission.SYSTEM_ALERT_WINDOW"]
        : []),
    ],
  },
  web: { bundler: "metro", output: "single", name: "Linky" },
  plugins: [
    "expo-router",
    [
      "expo-camera",
      {
        cameraPermission: permissions.en.NSCameraUsageDescription,
        microphonePermission: isProductionVariant
          ? false
          : "Linky uses the microphone for voice calls.",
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
    [
      "expo-secure-store",
      { configureAndroidBackup: false, faceIDPermission: false },
    ],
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
    process.env.VERCEL_GIT_COMMIT_SHA ??
      process.env.GIT_COMMIT_SHA ??
      process.env.EAS_BUILD_GIT_COMMIT_HASH,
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
  const released = withExtensions(
    withAndroidSharing(
      withNfc(
        withBeacon(
          withSecp256k1(
            withoutBackups({
              ...config,
              version,
              extra: { ...config.extra, ...extra },
            }),
          ),
        ),
      ),
    ),
  );
  if (isProductionVariant) {
    withAndroidManifest(released, (mod) => {
      const { manifest } = mod.modResults;
      // Expo ImagePicker asks for storage only when taking a photo before Android 10.
      for (const { $ } of manifest["uses-permission"] ?? []) {
        if ($["android:name"] === "android.permission.WRITE_EXTERNAL_STORAGE")
          Object.assign($, {
            "android:maxSdkVersion": "28",
            "tools:replace": "android:maxSdkVersion",
          });
      }
      const optional = [
        "android.hardware.camera",
        "android.hardware.camera.autofocus",
        "android.hardware.microphone",
        "android.hardware.wifi",
      ];
      manifest["uses-feature"] = [
        ...(manifest["uses-feature"] ?? []).filter(
          ({ $ }) => !optional.includes($["android:name"]),
        ),
        ...optional.map((name) => ({
          $: { "android:name": name, "android:required": "false" as const },
        })),
      ];
      const app = AndroidConfig.Manifest.getMainApplicationOrThrow(
        mod.modResults,
      );
      const projection = "com.oney.WebRTCModule.MediaProjectionService";
      app.service = [
        ...(app.service ?? []).filter(
          ({ $ }) => $["android:name"] !== projection,
        ),
        { $: { "android:name": projection, "tools:node": "remove" } },
      ];
      return mod;
    });
    // Expo Dev Launcher adds local discovery during prebuild.
    withInfoPlist(released, (mod) => {
      delete mod.modResults.NSLocalNetworkUsageDescription;
      delete mod.modResults.NSBonjourServices;
      // PHPicker grants access to the chosen images. Only Android registers a background task.
      delete mod.modResults.NSPhotoLibraryUsageDescription;
      mod.modResults.UIBackgroundModes = (
        mod.modResults.UIBackgroundModes ?? []
      ).filter((mode) => mode !== "fetch");
      return mod;
    });
    withXcodeProject(released, (mod) => {
      const project = mod.modResults;
      const { firstTarget, uuid } = project.getFirstTarget();
      const phases: { comment: string }[] = firstTarget.buildPhases;
      const name = "Install SDK privacy manifests";
      if (phases.some(({ comment }) => comment === name)) return mod;
      project.addBuildPhase([], "PBXShellScriptBuildPhase", name, uuid, {
        shellPath: "/bin/bash",
        shellScript: 'bash "$PROJECT_DIR/../scripts/ios-privacy.sh"',
      });
      const embed = phases.findIndex(
        ({ comment }) => comment === "[CP] Embed Pods Frameworks",
      );
      if (embed !== -1) {
        const added = phases.pop();
        if (added) phases.splice(embed, 0, added);
      }
      return mod;
    });
    // Expo selects cached bundles by scope before JS runs, even after a channel override is removed.
    withExpoPlist(released, (mod) => {
      Object.assign(mod.modResults, {
        EXUpdatesScopeKey: "fit.linky.app.production",
      });
      return mod;
    });
  }
  return process.env.LINKY_NATIVE_SERVICES === "local"
    ? withCleartextTraffic(released)
    : released;
};
