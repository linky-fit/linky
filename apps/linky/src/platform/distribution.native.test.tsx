import { beforeEach, expect, it, vi } from "vitest";

const { platform, current, nativeModule } = vi.hoisted(() => ({
  platform: { OS: "ios" },
  current: vi.fn<() => Promise<string>>(),
  nativeModule: vi.fn(),
}));
vi.mock("react-native", () => ({ Platform: platform }));
vi.mock("expo", () => ({ requireOptionalNativeModule: nativeModule }));

beforeEach(() => {
  platform.OS = "ios";
  nativeModule.mockReturnValue({ current });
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
