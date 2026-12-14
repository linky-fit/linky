import { readFileSync } from "node:fs";

const appManifest = new URL("../linky/package.json", import.meta.url);
const { version } = JSON.parse(readFileSync(appManifest, "utf8"));

const nightly = process.env.LINKY_DESKTOP_NIGHTLY_BUILD;

/** @type {import("electron-builder").Configuration} */
export default {
  appId: "fit.linky.desktop",
  extraMetadata: {
    version: nightly ? `${version}-nightly.${nightly}` : version,
  },
  directories: { output: "release" },
  files: ["dist/**", "assets/**"],
  mac: {
    target: [{ target: "dmg", arch: "arm64" }],
    category: "public.app-category.finance",
    // The beta is ad-hoc signed: no Developer ID, so no notarization either.
    identity: "-",
    hardenedRuntime: false,
    extendInfo: {
      // Start without an icon until the shell knows whether to show it.
      LSUIElement: true,
      NSMicrophoneUsageDescription:
        "Linky uses the microphone for voice calls you start or answer.",
      NSCameraUsageDescription: "Linky scans QR codes with the camera.",
    },
  },
  dmg: { artifactName: "linky-mac-arm64.dmg" },
};
