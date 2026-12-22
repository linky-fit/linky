import { installDistribution } from "@linky-fit/linky-core/platform/features";
import { expect, it, vi } from "vitest";
import {
  runningChannel,
  isNightlyBuild,
  versionLabel,
} from "./buildInfo.native";

const updates = vi.hoisted(() => ({
  channel: "nightly",
  isEmbeddedLaunch: false,
  manifest: {},
}));
vi.mock("expo-updates", () => updates);
const bundled = vi.hoisted(() => ({ commit: "" }));
vi.mock("expo", () => ({
  requireOptionalNativeModule: () => ({ manifest: { extra: bundled } }),
}));
const headers = vi.hoisted((): Record<string, string> => ({}));
vi.mock("expo-constants", () => ({
  default: {
    expoConfig: {
      updates: { requestHeaders: headers },
      extra: { commit: "abcdef0" },
    },
  },
}));

it.each([
  { embedded: true, manifest: {}, followed: "nightly", running: "production" },
  {
    embedded: false,
    manifest: { metadata: { branch: "nightly" } },
    followed: "production",
    running: "nightly",
  },
  {
    embedded: false,
    manifest: { extra: { branch: "production" } },
    followed: "nightly",
    running: "production",
  },
  {
    embedded: false,
    manifest: { metadata: { branch: "other" } },
    followed: "nightly",
    running: null,
  },
])(
  "identifies $running from the running bundle while following $followed",
  ({ embedded, manifest, followed, running }) => {
    installDistribution("android");
    headers["expo-channel-name"] = "production";
    Object.assign(updates, {
      channel: followed,
      isEmbeddedLaunch: embedded,
      manifest,
    });
    expect(runningChannel()).toBe(running);
    expect(isNightlyBuild()).toBe(running === "nightly");
    expect(versionLabel("26.12.1")).toBe(
      running === "nightly" ? "26.12.1 Nightly (abcdef0)" : "26.12.1 (abcdef0)",
    );
  },
);

it("leaves an unmarked embedded build unidentified even when following Nightly", () => {
  updates.isEmbeddedLaunch = true;
  updates.channel = "nightly";
  delete headers["expo-channel-name"];
  expect(runningChannel()).toBeNull();
});

it.each(["appStore", "testFlight", "unknown"] as const)(
  "shows only a running commit that differs from the bundled one on %s",
  (source) => {
    installDistribution(source);
    updates.manifest = { metadata: { branch: "production" } };
    updates.isEmbeddedLaunch = true;
    headers["expo-channel-name"] = "production";
    bundled.commit = "1234567";
    expect(versionLabel("26.12.1")).toBe("26.12.1");
    updates.isEmbeddedLaunch = false;
    expect(versionLabel("26.12.1")).toBe("26.12.1 (abcdef0)");
    bundled.commit = "abcdef0";
    expect(versionLabel("26.12.1")).toBe("26.12.1");
    bundled.commit = "";
    expect(versionLabel("26.12.1")).toBe("26.12.1");
  },
);
