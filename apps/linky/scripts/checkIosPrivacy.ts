import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, resolve } from "node:path";

const app = process.argv[2];
assert(app, "Pass the production Release Linky.app path");
const signed = existsSync(`${app}/_CodeSignature`);

const plist = (file: string, input?: Buffer): Record<string, unknown> =>
  JSON.parse(
    execFileSync("plutil", ["-convert", "json", "-o", "-", "--", file], {
      input,
      encoding: "utf8",
    }),
  );

const entitlements = (bundle: string) => {
  if (signed)
    return plist(
      "-",
      execFileSync("codesign", ["-d", "--entitlements", "-", "--xml", bundle]),
    );
  const name = basename(bundle).split(".")[0];
  return plist(resolve(import.meta.dir, `../ios/${name}/${name}.entitlements`));
};

const info = plist(`${app}/Info.plist`);
assert.equal(info.CFBundleIdentifier, "fit.linky.app");
const prompts = [
  "NFCReaderUsageDescription",
  "NSBluetoothAlwaysUsageDescription",
  "NSCameraUsageDescription",
];
assert.deepEqual(
  Object.keys(info)
    .filter((key) => key.endsWith("UsageDescription"))
    .sort(),
  prompts,
);
assert.deepEqual(info.UIBackgroundModes, [
  "bluetooth-central",
  "bluetooth-peripheral",
]);
assert(!info.NSBonjourServices && !info.LinkyVoiceDistributions);
for (const language of ["en", "cs", "de", "pt", "sk"]) {
  const strings = plist(`${app}/${language}.lproj/InfoPlist.strings`);
  for (const key of prompts) {
    assert(strings[key], `Missing ${language} ${key}`);
    if (language === "en") assert.equal(strings[key], info[key]);
    else
      assert.notEqual(
        strings[key],
        info[key],
        `Untranslated ${language} ${key}`,
      );
  }
}

const caps = entitlements(app);
assert.deepEqual(caps["com.apple.developer.nfc.readersession.formats"], [
  "TAG",
]);
assert.equal(caps["com.apple.developer.usernotifications.communication"], true);
assert.deepEqual(caps["com.apple.developer.associated-domains"], [
  "applinks:linky.fit",
]);
if (signed) assert.equal(caps["aps-environment"], "production");
else
  console.log(
    "Unsigned build. Checking generated entitlements only. Verify APNs on the signed export.",
  );
for (const target of [
  app,
  `${app}/PlugIns/LinkyShare.appex`,
  `${app}/PlugIns/LinkyNotificationService.appex`,
]) {
  assert(existsSync(`${target}/Info.plist`), target);
  assert.deepEqual(
    entitlements(target)["com.apple.security.application-groups"],
    ["group.fit.linky.app"],
    target,
  );
}

const openssl = `${app}/QuickCryptoOpenSSL.bundle`;
const resources = plist(`${openssl}/Info.plist`);
assert.equal(resources.CFBundlePackageType, "BNDL");
assert(!("CFBundleExecutable" in resources));
for (const bundle of [
  app,
  `${app}/Frameworks/hermesvm.framework`,
  `${app}/Frameworks/SDWebImage.framework`,
  openssl,
]) {
  const manifest = plist(`${bundle}/PrivacyInfo.xcprivacy`);
  const reasons = manifest.NSPrivacyAccessedAPITypes;
  assert(
    Array.isArray(reasons) &&
      reasons.some(
        (entry) =>
          entry.NSPrivacyAccessedAPIType ===
            "NSPrivacyAccessedAPICategoryFileTimestamp" &&
          entry.NSPrivacyAccessedAPITypeReasons.includes("C617.1"),
      ),
    `Missing container metadata reason in ${bundle}`,
  );
}
const imports = execFileSync(
  "nm",
  ["-u", `${app}/${info.CFBundleExecutable}`],
  { encoding: "utf8" },
);
assert.doesNotMatch(imports, /\b_f?statfs\b/);
console.log("Linky iOS privacy checks passed");
