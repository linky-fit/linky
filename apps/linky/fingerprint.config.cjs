const { DEFAULT_SOURCE_SKIPS, SourceSkips } = require("expo/fingerprint");

// app.config.ts embeds extra.commit and extra.changelog on every build; skip extra so JS-only commits keep the same native fingerprint.
module.exports = {
  sourceSkips: DEFAULT_SOURCE_SKIPS | SourceSkips.ExpoConfigExtraSection,
  // Rotating the embedded code-signing cert in place changes what the native binary trusts.
  extraSources: [
    {
      type: "file",
      filePath: "certs/certificate.pem",
      reasons: ["expoUpdatesCodeSigningCertificate"],
    },
  ],
};
