import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render, settle } from "../../test/render";
import { OtaUpdatesScreen } from "./OtaUpdatesScreen.native";

type UpdatesState = {
  isChecking: boolean;
  isDownloading: boolean;
  isUpdateAvailable: boolean;
  isUpdatePending: boolean;
  lastCheckForUpdateTimeSinceRestart?: Date;
  checkError?: Error;
};

type CheckResult = {
  isAvailable: boolean;
  isRollBackToEmbedded: boolean;
  reason?: string;
};
type LogEntry = {
  timestamp: number;
  level: string;
  code: string;
  message: string;
};

const updates: {
  isEnabled: boolean;
  state: UpdatesState;
  useUpdates: Mock<() => UpdatesState>;
  checkForUpdateAsync: Mock<() => Promise<CheckResult>>;
  readLogEntriesAsync: Mock<() => Promise<LogEntry[]>>;
  setUpdateRequestHeadersOverride: Mock<
    (headers: Readonly<Record<string, string>>) => void
  >;
} = vi.hoisted(() => ({
  isEnabled: true,
  state: {
    isChecking: false,
    isDownloading: false,
    isUpdateAvailable: false,
    isUpdatePending: false,
  },
  useUpdates: vi.fn(),
  checkForUpdateAsync: vi.fn(),
  readLogEntriesAsync: vi.fn(),
  setUpdateRequestHeadersOverride: vi.fn(),
}));
vi.mock("expo-updates", () => ({
  get isEnabled() {
    return updates.isEnabled;
  },
  channel: "development",
  runtimeVersion: "fingerprint-1",
  updateId: "1a2b3c4d-0000-0000-0000-000000000000",
  isEmbeddedLaunch: false,
  isEmergencyLaunch: false,
  emergencyLaunchReason: null,
  launchDuration: 120,
  checkAutomatically: "ON_LOAD",
  createdAt: null,
  useUpdates: updates.useUpdates.mockImplementation(() => updates.state),
  checkForUpdateAsync: updates.checkForUpdateAsync,
  readLogEntriesAsync: updates.readLogEntriesAsync,
  setUpdateRequestHeadersOverride: updates.setUpdateRequestHeadersOverride,
}));
vi.mock("expo-constants", () => ({
  default: {
    expoConfig: {
      updates: {
        url: "https://ota.example",
        requestHeaders: { "expo-channel-name": "development" },
      },
    },
  },
}));
vi.mock("@linky-fit/linky-core/inspector/appLog", () => ({
  reportAppLog: vi.fn(),
}));
vi.mock("../platform/restart.native", () => ({
  takeUpdateOnNextRestart: vi.fn(),
}));

const text = (container: HTMLElement, testId: string) =>
  byTestId(container, testId)?.textContent ?? "";

describe("the Over-the-air updates screen", () => {
  afterEach(() => {
    updates.isEnabled = true;
    vi.clearAllMocks();
  });

  it("shows the running update, its runtime version and expo-updates' log, newest first", async () => {
    updates.readLogEntriesAsync.mockResolvedValue([
      { timestamp: 1000, level: "info", code: "None", message: "older" },
      {
        timestamp: 2000,
        level: "error",
        code: "NoUpdatesAvailable",
        message: "newer",
      },
    ]);
    const container = await render(<OtaUpdatesScreen />);
    await settle();

    expect(text(container, "ota-running")).toContain("1a2b3c4d");
    expect(text(container, "ota-runtime-version")).toContain("fingerprint-1");
    expect(text(container, "ota-server")).toContain("https://ota.example");
    const log = text(container, "ota-log");
    expect(log.indexOf("newer")).toBeLessThan(log.indexOf("older"));
  });

  it("follows a picked channel, keeping it selected, and checks it right away with the server's answer shown", async () => {
    updates.readLogEntriesAsync.mockResolvedValue([]);
    updates.checkForUpdateAsync.mockResolvedValue({
      isAvailable: false,
      isRollBackToEmbedded: false,
      reason: "noUpdateAvailableOnServer",
    });
    const container = await render(<OtaUpdatesScreen />);
    const production = byTestId(container, "ota-channel-production");
    expect(production?.getAttribute("aria-pressed")).toBe("false");

    await press(production);
    await settle();

    expect(updates.setUpdateRequestHeadersOverride).toHaveBeenCalledWith({
      "expo-channel-name": "production",
    });
    expect(updates.checkForUpdateAsync).toHaveBeenCalledOnce();
    expect(
      byTestId(container, "ota-channel-production")?.getAttribute(
        "aria-pressed",
      ),
    ).toBe("true");
    expect(text(container, "ota-last-check")).toContain(
      "noUpdateAvailableOnServer",
    );
  });

  it("says updates are off in a build without them, reading no update state", async () => {
    updates.isEnabled = false;
    const container = await render(<OtaUpdatesScreen />);

    expect(container.textContent).toContain(
      "Over-the-air updates are off in this build",
    );
    expect(updates.useUpdates).not.toHaveBeenCalled();
  });
});
