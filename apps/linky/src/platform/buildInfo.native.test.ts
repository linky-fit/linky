import { afterEach, describe, expect, it, vi } from "vitest";
import { isNightlyBuild, versionLabel } from "./buildInfo.native";

const updates: {
  channel: string | null;
  isEmbeddedLaunch: boolean;
  updateId: string | null;
} = vi.hoisted(() => ({
  channel: "nightly",
  isEmbeddedLaunch: true,
  updateId: "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0",
}));
vi.mock("expo-updates", () => ({
  get channel() {
    return updates.channel;
  },
  get isEmbeddedLaunch() {
    return updates.isEmbeddedLaunch;
  },
  get updateId() {
    return updates.updateId;
  },
}));
vi.mock("expo-constants", () => ({
  default: { expoConfig: { extra: { commit: "0123abc" } } },
}));

describe("a phone's build info", () => {
  afterEach(() => {
    updates.channel = "nightly";
    updates.isEmbeddedLaunch = true;
  });

  it("names the nightly channel and the over-the-air update it runs", () => {
    updates.isEmbeddedLaunch = false;
    expect(isNightlyBuild()).toBe(true);
    expect(versionLabel("26.12.1")).toBe(
      "26.12.1 nightly (0123abc) update 0f1e2d3c",
    );
  });

  it("shows only the version and commit for a production build on its embedded bundle", () => {
    updates.channel = "production";
    expect(isNightlyBuild()).toBe(false);
    expect(versionLabel("26.12.1")).toBe("26.12.1 (0123abc)");
  });

  it("leaves the channel out when the build has none, as a development build", () => {
    updates.channel = null;
    expect(isNightlyBuild()).toBe(false);
    expect(versionLabel("26.12.1")).toBe("26.12.1 (0123abc)");
  });
});
