import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { setStringAsync } from "expo-clipboard";
import { expect, it, vi } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render } from "../../test/render";
import { UpdateBanner } from "../push/UpdateBanner.native";
import { OtaUpdatesScreen } from "./OtaUpdatesScreen.native";

const { override, check, useUpdates } = vi.hoisted(() => ({
  override: vi.fn(),
  useUpdates: vi.fn(() => ({})),
  check: vi.fn(async () => ({
    isAvailable: true,
    manifest: { id: "new-update" },
  })),
}));

vi.mock("@linky-fit/linky-core/inspector/appLog", () => ({
  reportAppLog: vi.fn(),
}));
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
  fetchUpdateAsync: async () => ({
    isNew: true,
    manifest: { id: "new-update" },
  }),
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
  await press(byTestId(screen, "ota-copy-report"));
  const report = vi.mocked(setStringAsync).mock.lastCall?.[0] ?? "";
  expect(JSON.parse(report)).toMatchObject({
    channel: "nightly",
    runningChannel: "production",
    version: "26.12.1",
    commit: "abcdef0",
  });

  await press(production);
  expect(override).toHaveBeenLastCalledWith({
    "expo-channel-name": "production",
    "expo-app-id": "app",
  });
  expect(check).toHaveBeenCalledTimes(2);
  await press(byTestId(screen, "ota-check"));
  expect(check).toHaveBeenCalledTimes(3);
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
