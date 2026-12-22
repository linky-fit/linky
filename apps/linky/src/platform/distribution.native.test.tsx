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

it("keeps the conservative policy when iOS cannot identify the installer", async () => {
  const source = async () => (await launch()).distributionReady;
  nativeModule.mockReturnValueOnce(null);
  expect(await source()).toBe("unknown");
  current.mockRejectedValueOnce(new Error("unavailable"));
  expect(await source()).toBe("unknown");
  current.mockResolvedValueOnce("web");
  expect(await source()).toBe("unknown");
});

it("lets boot continue if the distributor lookup stalls", async () => {
  vi.useFakeTimers();
  try {
    current.mockReturnValueOnce(new Promise(() => {}));
    const { distributionReady } = await launch();
    await vi.runAllTimersAsync();
    expect(await distributionReady).toBe("unknown");
  } finally {
    vi.useRealTimers();
  }
});

it("enables calls for a headless Android task without MarketplaceKit", async () => {
  platform.OS = "android";
  nativeModule.mockClear();
  const { isFeatureEnabled } = await launch();
  expect(isFeatureEnabled("voiceCalls")).toBe(true);
  expect(nativeModule).not.toHaveBeenCalled();
});

it.each(["appStore", "testFlight", "iosMarketplace", "unknown", "development"])(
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

it("leaves a separate Nightly build on its own channel", async () => {
  nativeModule.mockReturnValue({ current, embeddedChannel: "nightly" });
  current.mockResolvedValueOnce("unknown");
  const { distributionReady } = await launch();
  await distributionReady;
  expect(updates.setUpdateRequestHeadersOverride).not.toHaveBeenCalled();
});

it("cannot mistake a downloaded bundle for a separate Nightly build", async () => {
  headers["expo-channel-name"] = "nightly";
  nativeModule.mockReturnValue(null);
  const { distributionReady } = await launch();
  await distributionReady;
  expect(updates.setUpdateRequestHeadersOverride).toHaveBeenCalledWith(null);
});

it("still boots but skips checks if an old Nightly override cannot be cleared", async () => {
  current.mockResolvedValueOnce("testFlight");
  updates.setUpdateRequestHeadersOverride.mockImplementationOnce(() => {
    throw new Error("disabled");
  });
  expect(await (await launch()).distributionReady).toBe("testFlight");
  const { fetchOtaUpdate, reloadIntoNewestUpdate } =
    await import("./otaUpdate.native");
  expect(await fetchOtaUpdate()).toBeNull();
  expect(updates.checkForUpdateAsync).not.toHaveBeenCalled();
  const reload = vi.fn(async () => {});
  await reloadIntoNewestUpdate(reload);
  expect(updates.reloadAsync).not.toHaveBeenCalled();
  expect(reload).toHaveBeenCalledOnce();
});
