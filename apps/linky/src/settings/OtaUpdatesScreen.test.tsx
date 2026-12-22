import { installDistribution } from "@linky-fit/linky-core/platform/features";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { toastsAtom } from "@linky-fit/linky-core/state/shell/toasts";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { setStringAsync } from "expo-clipboard";
import { Redirect } from "expo-router";
import { beforeEach, expect, it, vi } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render } from "../../test/render";
import { followOtaChannel } from "../platform/otaChannel.native";
import { fetchOtaUpdate } from "../platform/otaUpdate.native";
import { shareFile } from "../platform/fileExport";
import { UpdateBanner } from "../push/UpdateBanner.native";
import { OtaUpdatesScreen } from "./OtaUpdatesScreen.native";

const { override, check, download, useUpdates, readLog } = vi.hoisted(() => ({
  readLog: vi.fn(async () => [
    {
      timestamp: 0,
      level: "info",
      code: "Check",
      message: "Finished checking",
    },
  ]),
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

vi.mock(import("../platform/fileExport"), async (original) => ({
  ...(await original()),
  shareFile: vi.fn(async () => undefined),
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
  readLogEntriesAsync: readLog,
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

it("asks before following Nightly and keeps the running Production version until restart", async () => {
  const screen = await render(<OtaUpdatesScreen />);
  const nightly = byTestId(screen, "ota-channel-nightly");
  const production = byTestId(screen, "ota-channel-production");
  await press(production);
  await press(nightly);
  expect(byTestId(document.body, "ota-nightly-confirm")).not.toBeNull();
  await press(byTestId(document.body, "ota-nightly-cancel"));
  expect(override).not.toHaveBeenCalled();
  expect(check).not.toHaveBeenCalled();

  await press(nightly);
  await press(byTestId(document.body, "ota-nightly-confirm"));
  expect(override).toHaveBeenCalledWith({
    "expo-channel-name": "nightly",
    "expo-app-id": "app",
  });
  expect(check).toHaveBeenCalledTimes(1);
  for (const tag of ["otaUpdate.checked", "otaUpdate.downloaded"])
    expect(reportAppLog).toHaveBeenCalledWith(
      expect.objectContaining({
        tag,
        payload: expect.objectContaining({ channel: "nightly" }),
      }),
    );
  expect(nightly?.getAttribute("aria-pressed")).toBe("true");
  const running = byTestId(screen, "ota-running")?.textContent;
  expect(running).toContain("Production");
  expect(running).toContain("26.12.1");
  expect(running).toContain("abcdef0");
  await press(byTestId(screen, "ota-running"));
  expect(setStringAsync).toHaveBeenLastCalledWith("abcdef0");
  expect(byTestId(screen, "ota-log")).toBeNull();
  expect(readLog).not.toHaveBeenCalled();
  await press(byTestId(screen, "ota-share-report"));
  expect(readLog).toHaveBeenCalledWith(86_400_000);
  expect(setStringAsync).toHaveBeenLastCalledWith("abcdef0");
  const file = vi.mocked(shareFile).mock.lastCall?.[0];
  expect(file).toMatchObject({
    title: "Share report",
    type: "application/json",
    fileName: "linky-ota-report.json",
  });
  expect(JSON.parse(String(file?.bytes))).toMatchObject({
    channel: "nightly",
    runningChannel: "production",
    version: "26.12.1",
    commit: "abcdef0",
    lastCheck: { isAvailable: true, updateId: "new-update" },
    log: [expect.stringContaining("Finished checking")],
  });
  expect(String(file?.bytes)).not.toContain('"manifest"');
  expect(screen.textContent).not.toContain("Finished checking");
  expect(reportAppLog).toHaveBeenCalledWith(
    expect.objectContaining({ tag: "otaUpdate.shareRequested" }),
  );

  await press(production);
  expect(override).toHaveBeenLastCalledWith({
    "expo-channel-name": "production",
    "expo-app-id": "app",
  });
  expect(check).toHaveBeenCalledTimes(2);
  await press(byTestId(screen, "ota-check"));
  expect(check).toHaveBeenCalledTimes(3);
});

it("shares without logs if unavailable and only flags real share failures", async () => {
  const registry = makeTestAppRegistry();
  const screen = await render(<OtaUpdatesScreen />, registry);
  const share = byTestId(screen, "ota-share-report");
  readLog.mockRejectedValueOnce(new Error("No logs"));
  vi.mocked(shareFile).mockRejectedValueOnce(new Error("Cancelled"));
  await press(share);
  expect(
    JSON.parse(String(vi.mocked(shareFile).mock.lastCall?.[0].bytes)),
  ).toMatchObject({ log: [] });
  expect(registry.get(toastsAtom)).toHaveLength(0);
  vi.mocked(shareFile).mockRejectedValueOnce(new Error("Cannot export"));
  await press(share);
  expect(registry.get(toastsAtom)[0]?.message).toBe("Sharing failed.");
});

it("identifies a pending Nightly download even when following Production", async () => {
  useUpdates.mockReturnValue({
    isUpdatePending: true,
    downloadedUpdate: {
      updateId: "new-update",
      manifest: { metadata: { branch: "nightly" } },
    },
  });
  const screen = await render(
    <>
      <UpdateBanner />
      <OtaUpdatesScreen />
    </>,
  );
  expect(byTestId(screen, "ota-install")?.textContent).toContain("Nightly");
  expect(screen.textContent).toContain("A Nightly update is ready");
  expect(byTestId(screen, "ota-running")?.textContent).toContain("Production");
  expect(reportAppLog).toHaveBeenCalledWith(
    expect.objectContaining({
      tag: "otaUpdate.pending",
      payload: { channel: "nightly" },
    }),
  );
});

it.each(["appStore", "testFlight", "iosMarketplace", "unknown"] as const)(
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
    expect(screen.textContent).not.toContain("Changing channels");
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

it.each([
  { type: "new", manifest: { metadata: { branch: "production" } } },
  { type: "rollback" },
])(
  "still offers a Production $type update on iOS",
  async (downloadedUpdate) => {
    installDistribution("appStore");
    useUpdates.mockReturnValue({ isUpdatePending: true, downloadedUpdate });
    const screen = await render(
      <>
        <UpdateBanner />
        <OtaUpdatesScreen />
      </>,
    );
    expect(byTestId(screen, "ota-install")).toBeNull();
    expect(screen.textContent).toContain("A new version of Linky is available");
    expect(screen.textContent).not.toContain("Nightly");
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
