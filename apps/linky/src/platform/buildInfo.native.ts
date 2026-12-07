import Constants from "expo-constants";
import * as Updates from "expo-updates";

const commit = Constants.expoConfig?.extra?.commit;

/** The commit the running bundle was made from (app.config.ts); empty when the build could not tell. */
export const appCommit = typeof commit === "string" ? commit : "";

/** Whether this is the nightly build, which runs `main`: a phone build on the nightly update channel. */
export const isNightlyBuild = (): boolean => Updates.channel === "nightly";

const otaUpdateLabel = (): string =>
  Updates.isEmbeddedLaunch || !Updates.updateId
    ? ""
    : `update ${Updates.updateId.slice(0, 8)}`;

/** The version line of Settings: `<version> <channel> (<commit>) update <id>`, the channel unless production, the update id when running one. */
export const versionLabel = (version: string): string =>
  [
    version,
    Updates.channel === "production" ? "" : (Updates.channel ?? ""),
    appCommit ? `(${appCommit})` : "",
    otaUpdateLabel(),
  ]
    .filter(Boolean)
    .join(" ");
