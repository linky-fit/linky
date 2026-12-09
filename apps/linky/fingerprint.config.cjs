const { DEFAULT_SOURCE_SKIPS, SourceSkips } = require("expo/fingerprint");

// app.config.ts embeds extra.commit and extra.changelog on every build, and switches name/bundle id
// on APP_VARIANT; skip those so JS-only commits published by `bun run ota` match the production binary's hash.
module.exports = {
  sourceSkips:
    DEFAULT_SOURCE_SKIPS |
    SourceSkips.ExpoConfigExtraSection |
    SourceSkips.ExpoConfigNames |
    SourceSkips.ExpoConfigIosBundleIdentifier |
    SourceSkips.ExpoConfigAndroidPackage,
  // Rotating the embedded code-signing cert in place changes what the native binary trusts.
  extraSources: [
    {
      type: "file",
      filePath: "certs/certificate.pem",
      reasons: ["expoUpdatesCodeSigningCertificate"],
    },
  ],
};
