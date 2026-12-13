import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { Schema } from "effect";
import { expect, it } from "vitest";
import { build } from "./eas.json";

const decode = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      ios: Schema.Struct({ bundleIdentifier: Schema.String }),
      _internal: Schema.Struct({
        modResults: Schema.Struct({
          ios: Schema.Struct({
            expoPlist: Schema.Record(Schema.String, Schema.Unknown),
            infoPlist: Schema.Record(Schema.String, Schema.Unknown),
          }),
        }),
      }),
    }),
  ),
);

function iosConfig(env: Record<string, string>) {
  const cli = createRequire(import.meta.url).resolve("expo/bin/cli");
  const config = decode(
    execFileSync("node", [cli, "config", "--type", "introspect", "--json"], {
      cwd: __dirname,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      env: {
        ...process.env,
        LINKY_IOS_NOTARIZATION: undefined,
        ...build.production.env,
        ...env,
      },
    }),
  );
  expect(config.ios.bundleIdentifier).toBe("fit.linky.app");
  const { infoPlist } = config._internal.modResults.ios;
  expect(infoPlist).not.toHaveProperty("NSLocalNetworkUsageDescription");
  expect(infoPlist).not.toHaveProperty("NSBonjourServices");
  return config._internal.modResults.ios;
}

it("keeps signed updates on the production channel for TestFlight", () => {
  const { expoPlist } = iosConfig({});
  expect(expoPlist).toMatchObject({
    EXUpdatesEnabled: true,
    EXUpdatesURL: "https://ota.linky.fit/manifest",
    EXUpdatesCodeSigningCertificate:
      expect.stringContaining("BEGIN CERTIFICATE"),
    EXUpdatesRequestHeaders: { "expo-channel-name": "production" },
  });
});

it("ships the notarization build with only the embedded bundle", () => {
  expect(build.notarization.extends).toBe("production");
  const { expoPlist, infoPlist } = iosConfig(build.notarization.ios.env);
  expect(expoPlist.EXUpdatesEnabled).toBe(false);
  expect(expoPlist).not.toHaveProperty("EXUpdatesURL");
  expect(expoPlist).not.toHaveProperty("EXUpdatesRequestHeaders");
  expect(infoPlist.NSPhotoLibraryUsageDescription).toContain("QR");
  expect(infoPlist.NSCameraUsageDescription).toContain("QR");
  expect(infoPlist).not.toHaveProperty("NSFaceIDUsageDescription");
  expect(infoPlist).not.toHaveProperty("NSMicrophoneUsageDescription");
});
