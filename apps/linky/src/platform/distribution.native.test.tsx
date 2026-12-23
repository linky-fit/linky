import { beforeEach, expect, it, vi } from "vitest";

const { platform, current, nativeModule, updates, headers } = vi.hoisted(
  () => ({
    updates: {
      isEmbeddedLaunch: false,
      checkForUpdateAsync: vi.fn(),
      reloadAsync: vi.fn(),
      isEnabled: true,
      channel: "nightly",
      setUpdateRequestHeadersOverride: vi.fn(),
    },
    headers: { "expo-channel-name": "production" },
    platform: { OS: "ios" },
    current: vi.fn<() => Promise<string>>(),
    nativeModule: vi.fn(),
  }),
);
vi.mock("expo-updates", () => updates);
vi.mock("expo-constants", () => ({
  default: { expoConfig: { updates: { requestHeaders: headers } } },
}));
vi.mock("react-native", () => ({ Platform: platform }));
vi.mock("expo", () => ({ requireOptionalNativeModule: nativeModule }));

beforeEach(() => {
  updates.setUpdateRequestHeadersOverride.mockReset();
  headers["expo-channel-name"] = "production";
  platform.OS = "ios";
  nativeModule.mockReturnValue({ current, embeddedChannel: "production" });
});

const launch = async () => {
  vi.resetModules();
  const { distributionReady } = await import("./distribution.native");
  const { isFeatureEnabled } =
    await import("@linky-fit/linky-core/platform/features");
  return { distributionReady, isFeatureEnabled };
};

it("checks the installer once per launch even without UI boot", async () => {
  for (const source of [
    "iosMarketplace",
    "appStore",
    "testFlight",
    "development",
  ]) {
    current.mockResolvedValueOnce(source);
    const { distributionReady, isFeatureEnabled } = await launch();
    expect(await distributionReady).toBe(source);
    expect(isFeatureEnabled("voiceCalls")).toBe(
      source === "iosMarketplace" || source === "development",
    );
  }
});

it("keeps marketplace features but skips calls on a build without microphone access", async () => {
  nativeModule.mockReturnValueOnce({ current, voiceDistributions: [] });
  current.mockResolvedValueOnce("iosMarketplace");
  const { distributionReady, isFeatureEnabled } = await launch();
  await distributionReady;
  expect(isFeatureEnabled("voiceCalls")).toBe(false);
  expect(isFeatureEnabled("onchainTransfers")).toBe(true);
});

it("keeps the conservative policy when iOS cannot identify the installer", async () => {
  const source = async () => (await launch()).distributionReady;
  nativeModule.mockReturnValueOnce(null);
  expect(await source()).toBe("unknown");
  current.mockRejectedValueOnce(new Error("unavailable"));
  expect(await source()).toBe("unknown");
  current.mockResolvedValueOnce("web");
  expect(await source()).toBe("unknown");
});

it.each(["appStore", "development"])(
  "restores the OTA channel after identifying %s, even headless",
  async (source) => {
    current.mockResolvedValueOnce(source);
    const { distributionReady } = await launch();
    await distributionReady;
    const { followedOtaChannel } = await import("./otaChannel.native");
    if (source === "development") {
      expect(updates.setUpdateRequestHeadersOverride).not.toHaveBeenCalled();
      expect(followedOtaChannel()).toBe("nightly");
    } else {
      expect(updates.setUpdateRequestHeadersOverride).toHaveBeenCalledWith(
        null,
      );
      expect(followedOtaChannel()).toBe("production");
    }
  },
);
