import { installDistribution } from "@linky-fit/linky-core/platform/features";
import { Redirect } from "expo-router";
import { beforeEach, expect, it, vi } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render } from "../../test/render";
import { followOtaChannel } from "../platform/otaChannel.native";
import { fetchOtaUpdate } from "../platform/otaUpdate.native";
import { UpdateBanner } from "../push/UpdateBanner.native";
import { OtaUpdatesScreen } from "./OtaUpdatesScreen.native";

const { override, check, download, useUpdates } = vi.hoisted(() => ({
  override: vi.fn(),
  useUpdates: vi.fn(() => ({})),
  download: vi.fn(async () => ({
    isNew: true,
    manifest: { id: "new-update" },
  })),
  check: vi.fn(async () => ({
    isAvailable: true,
    manifest: { id: "new-update", metadata: { branch: "production" } },
  })),
}));

vi.mock("@linky-fit/linky-core/inspector/appLog", () => ({
  reportAppLog: vi.fn(),
}));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));
vi.mock("expo-updates", () => ({
  channel: "production",
  isEnabled: true,
  isEmbeddedLaunch: true,
  manifest: {},
  updateId: "embedded-id",
  runtimeVersion: "runtime",
  checkAutomatically: "ON_LOAD",
  isEmergencyLaunch: false,
  emergencyLaunchReason: null,
  createdAt: null,
  launchDuration: 0,
  useUpdates,
  readLogEntriesAsync: async () => [],
  setUpdateRequestHeadersOverride: override,
  checkForUpdateAsync: check,
  fetchUpdateAsync: download,
}));
vi.mock("expo-constants", () => ({
  default: {
    expoConfig: {
      version: "26.12.1",
      extra: { commit: "abcdef0" },
      updates: {
        requestHeaders: {
          "expo-channel-name": "production",
          "expo-app-id": "app",
        },
      },
    },
  },
}));
vi.mock("../platform/restart.native", () => ({
  takeUpdateOnNextRestart: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  useUpdates.mockReturnValue({});
  installDistribution("android");
});

it.each(["appStore", "iosMarketplace"] as const)(
  "keeps Production checks but offers no switch or pending Nightly on %s",
  async (source) => {
    installDistribution(source);
    useUpdates.mockReturnValue({
      isUpdatePending: true,
      downloadedUpdate: {
        updateId: "cached",
        manifest: { extra: { branch: "nightly" } },
      },
    });
    const screen = await render(
      <>
        <UpdateBanner />
        <OtaUpdatesScreen />
      </>,
    );
    expect(screen.textContent).not.toContain("Nightly");
    expect(byTestId(screen, "ota-channel-nightly")).toBeNull();
    expect(byTestId(screen, "ota-install")).toBeNull();
    followOtaChannel("nightly");
    expect(override).not.toHaveBeenCalled();
    if (source === "iosMarketplace") {
      await press(byTestId(screen, "ota-check"));
    } else {
      expect(byTestId(screen, "ota-check")).toBeNull();
      expect(vi.mocked(Redirect).mock.calls[0]?.[0].href).toBe("/advanced");
      await fetchOtaUpdate();
    }
    expect(check).toHaveBeenCalledOnce();
    expect(download).toHaveBeenCalledOnce();
  },
);

it("skips a Nightly manifest returned by a Production check", async () => {
  installDistribution("iosMarketplace");
  check.mockResolvedValueOnce({
    isAvailable: true,
    manifest: { id: "nightly-update", metadata: { branch: "nightly" } },
  });
  const screen = await render(<OtaUpdatesScreen />);
  await press(byTestId(screen, "ota-check"));
  expect(check).toHaveBeenCalledOnce();
  expect(download).not.toHaveBeenCalled();
});
