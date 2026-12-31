import { Schema } from "effect";
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const modules = new URL("../../modules/", import.meta.url);
const Config = Schema.fromJsonString(
  Schema.Struct({ platforms: Schema.Array(Schema.String) }),
);

/** The modules one platform does without, and what does their job there. */
const onePlatform: Record<string, string> = {
  "app-badge": "android; expo-notifications sets the iOS badge",
  "backup-exclusion": "apple; the Android manifest excludes backups",
  "capacitor-secrets": "android; expo-secure-store reads the iOS keychain",
  distribution: "apple; Android has no marketplaces to tell apart",
  nip55: "android; NIP-55 uses Android intents and content providers",
};

// The app falls back in silence when a module is missing, so only this shows that a platform lacks one.
it.each(readdirSync(modules))("%s is built for both phones", (name) => {
  const config = readFileSync(
    new URL(`${name}/expo-module.config.json`, modules),
    "utf8",
  );
  const { platforms } = Schema.decodeUnknownSync(Config)(config);
  expect([...platforms].sort().join()).toBe(
    onePlatform[name]?.split(";")[0] ?? "android,apple",
  );
});
