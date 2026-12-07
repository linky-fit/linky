import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkOtaUpdateOnForeground, fetchOtaUpdate } from "./otaUpdate.native";

type ReportedRow = {
  readonly tag: string;
  readonly links?: Readonly<Record<string, string>>;
  readonly payload: Readonly<Record<string, unknown>>;
};

const native = vi.hoisted(() => ({
  isEnabled: true,
  checkForUpdateAsync: vi.fn(),
  fetchUpdateAsync: vi.fn(),
  appStateListeners: new Array<(state: string) => void>(),
  report: vi.fn<(row: ReportedRow) => void>(),
}));
vi.mock("expo-updates", () => ({
  get isEnabled() {
    return native.isEnabled;
  },
  channel: "nightly",
  updateId: "running-1",
  checkForUpdateAsync: native.checkForUpdateAsync,
  fetchUpdateAsync: native.fetchUpdateAsync,
}));
vi.mock("react-native", () => ({
  AppState: {
    addEventListener: (_: string, listener: (state: string) => void) => {
      native.appStateListeners.push(listener);
      return { remove: vi.fn() };
    },
  },
}));
vi.mock("@linky-fit/linky-core/inspector/appLog", () => ({
  reportAppLog: native.report,
}));

const reportedTags = () => native.report.mock.calls.map(([row]) => row.tag);

describe("fetchOtaUpdate", () => {
  beforeEach(() => {
    native.checkForUpdateAsync.mockResolvedValue({
      isAvailable: true,
      isRollBackToEmbedded: false,
      manifest: { id: "update-2" },
    });
    native.fetchUpdateAsync.mockResolvedValue({
      isNew: true,
      isRollBackToEmbedded: false,
      manifest: { id: "update-2" },
    });
  });

  afterEach(() => {
    native.isEnabled = true;
    native.appStateListeners = [];
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("downloads a newer update and reports the check and the download, linked by the update id", async () => {
    await fetchOtaUpdate();

    expect(native.fetchUpdateAsync).toHaveBeenCalledOnce();
    expect(
      native.report.mock.calls.map(([row]) => [row.tag, row.links]),
    ).toEqual([
      ["otaUpdate.checked", { otaUpdate: "update-2" }],
      ["otaUpdate.downloaded", { otaUpdate: "update-2" }],
    ]);
  });

  it("downloads nothing when the server has no newer update", async () => {
    native.checkForUpdateAsync.mockResolvedValue({
      isAvailable: false,
      isRollBackToEmbedded: false,
      reason: "noUpdateAvailableOnServer",
    });
    await fetchOtaUpdate();

    expect(native.fetchUpdateAsync).not.toHaveBeenCalled();
    expect(reportedTags()).toEqual(["otaUpdate.checked"]);
  });

  it("reports a failed check or download with its stage and keeps the running bundle", async () => {
    native.checkForUpdateAsync.mockRejectedValueOnce(new Error("offline"));
    await fetchOtaUpdate();
    native.fetchUpdateAsync.mockRejectedValueOnce(new Error("bad signature"));
    await fetchOtaUpdate();

    const failures = native.report.mock.calls
      .map(([row]) => row)
      .filter((row) => row.tag === "otaUpdate.failed")
      .map((row) => [row.payload.stage, row.payload.error]);
    expect(failures).toEqual([
      ["check", "offline"],
      ["download", "bad signature"],
    ]);
  });

  it("does nothing when expo-updates is disabled, as in a development build", async () => {
    native.isEnabled = false;
    await fetchOtaUpdate();

    expect(native.checkForUpdateAsync).not.toHaveBeenCalled();
    expect(native.report).not.toHaveBeenCalled();
  });

  it("checks again on coming to the foreground at most every 15 minutes", async () => {
    vi.useFakeTimers();
    const stop = checkOtaUpdateOnForeground();
    const [onChange] = native.appStateListeners;

    onChange?.("active");
    expect(native.checkForUpdateAsync).not.toHaveBeenCalled();

    vi.advanceTimersByTime(15 * 60 * 1000);
    onChange?.("background");
    onChange?.("active");
    onChange?.("active");
    expect(native.checkForUpdateAsync).toHaveBeenCalledOnce();
    stop();
  });
});
