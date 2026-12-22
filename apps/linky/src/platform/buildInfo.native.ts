import { isFeatureEnabled } from "@linky-fit/linky-core/platform/features";
import { Schema } from "effect";
import { requireOptionalNativeModule } from "expo";
import Constants from "expo-constants";
import * as Updates from "expo-updates";
import { OTA_CHANNELS } from "./otaChannel.native";

const commit = Constants.expoConfig?.extra?.commit;

/** The commit the running bundle was made from (app.config.ts); empty when the build could not tell. */
export const appCommit = typeof commit === "string" ? commit : "";

const hasBranch = Schema.is(
  Schema.Struct({ branch: Schema.Literals(OTA_CHANNELS) }),
);

/** Updates.channel includes the user's override, even when the embedded bundle is running. */
export const runningChannel = (): string | null => {
  if (Updates.isEmbeddedLaunch)
    return (
      Constants.expoConfig?.updates?.requestHeaders?.["expo-channel-name"] ??
      null
    );
  return manifestChannel(Updates.manifest);
};

export const manifestChannel = (
  manifest: typeof Updates.manifest | undefined,
) => {
  if (!manifest) return null;
  if ("metadata" in manifest && hasBranch(manifest.metadata))
    return manifest.metadata.branch;
  if ("extra" in manifest && hasBranch(manifest.extra))
    return manifest.extra.branch;
  return null;
};

export const isNightlyBuild = (): boolean => runningChannel() === "nightly";

const showCommit = (): boolean => {
  if (isFeatureEnabled("otaUpdateSettings")) return true;
  if (Updates.isEmbeddedLaunch) return false;
  // On iOS the native manifest stays bundled even when expoConfig follows an OTA.
  const bundled = requireOptionalNativeModule<{
    manifest?: typeof Constants.expoConfig;
  }>("ExponentConstants")?.manifest?.extra?.commit;
  return typeof bundled === "string" && bundled !== "" && bundled !== appCommit;
};

export const versionLabel = (version: string): string =>
  [
    version,
    isNightlyBuild() ? "Nightly" : "",
    appCommit && showCommit() ? `(${appCommit})` : "",
  ]
    .filter(Boolean)
    .join(" ");
