import Constants from "expo-constants";

const commit = Constants.expoConfig?.extra?.commit;

/** The commit the build was made from (app.config.ts); empty when the build could not tell. */
export const appCommit = typeof commit === "string" ? commit : "";

/** Whether this is the nightly build, which runs `main`: the nightly deployment's page. */
export const isNightlyBuild = (): boolean =>
  typeof location !== "undefined" && location.hostname.startsWith("nightly.");

/** The version line of Settings, as the Vite app shows it: `<version> nightly (<commit>)`. */
export const versionLabel = (version: string): string =>
  [
    version,
    isNightlyBuild() ? "nightly" : "",
    appCommit ? `(${appCommit})` : "",
  ]
    .filter(Boolean)
    .join(" ");
