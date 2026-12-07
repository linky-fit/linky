import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWalletWork } from "./walletWork";

const native = vi.hoisted(() => ({
  isEnabled: true,
  calls: new Array<string>(),
  reloadAsync: vi.fn(async () => {}),
  reloadAppAsync: vi.fn(async () => {}),
  report: vi.fn(),
}));
vi.mock("expo-updates", () => ({
  get isEnabled() {
    return native.isEnabled;
  },
  channel: "production",
  reloadAsync: native.reloadAsync,
}));
vi.mock("expo", () => ({ reloadAppAsync: native.reloadAppAsync }));
vi.mock("react-native", () => ({
  AppState: { addEventListener: vi.fn() },
  Keyboard: { dismiss: () => native.calls.push("dismissKeyboard") },
}));
vi.mock("@linky-fit/linky-core/inspector/appLog", () => ({
  reportAppLog: native.report,
}));

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A fresh module, as each launch starts without a pending update reload. */
const loadRestart = async () => {
  vi.resetModules();
  return import("./restart.native");
};

describe("a phone's restart", () => {
  let frames: (() => void)[];

  beforeEach(() => {
    frames = [];
    vi.stubGlobal("requestAnimationFrame", (frame: () => void) => {
      native.calls.push("waitFrame");
      frames.push(frame);
      return frames.length;
    });
    native.reloadAsync.mockImplementation(async () => {
      native.calls.push("reloadAsync");
    });
  });

  afterEach(() => {
    native.isEnabled = true;
    native.calls = [];
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  const runFrame = async () => {
    frames.splice(0).forEach((frame) => frame());
    await flush();
  };

  it("restarts only once wallet work settles, refusing new work meanwhile, with the keyboard down a frame ahead, on the bundle it runs", async () => {
    const { restartApp } = await loadRestart();
    const lifecycle = makeWalletWork(restartApp);
    const release = await lifecycle.acquireWalletWorkGuard();

    lifecycle.reload();
    await flush();
    expect(native.calls).toEqual([]);
    await expect(lifecycle.acquireWalletWorkGuard()).rejects.toThrow(
      "The app is restarting",
    );

    release();
    await flush();
    expect(native.calls).toEqual(["dismissKeyboard", "waitFrame"]);

    await runFrame();
    expect(native.reloadAppAsync).toHaveBeenCalledOnce();
    expect(native.reloadAsync).not.toHaveBeenCalled();
  });

  it("reloads into the downloaded update when the restart was asked to take it", async () => {
    const { restartApp, takeUpdateOnNextRestart } = await loadRestart();
    takeUpdateOnNextRestart();
    restartApp();
    await runFrame();

    expect(native.calls).toEqual([
      "dismissKeyboard",
      "waitFrame",
      "reloadAsync",
    ]);
    expect(native.reloadAppAsync).not.toHaveBeenCalled();
  });

  it("falls back to a plain reload and reports why when the update reload fails", async () => {
    native.reloadAsync.mockRejectedValue(new Error("no update to launch"));
    const { restartApp, takeUpdateOnNextRestart } = await loadRestart();
    takeUpdateOnNextRestart();
    restartApp();
    await runFrame();

    expect(native.reloadAppAsync).toHaveBeenCalledOnce();
    expect(native.report).toHaveBeenCalledWith(
      expect.objectContaining({
        tag: "otaUpdate.failed",
        payload: expect.objectContaining({
          stage: "reload",
          error: "no update to launch",
        }),
      }),
    );
  });

  it("reloads the bundle it runs when expo-updates is disabled, as in a development build", async () => {
    native.isEnabled = false;
    const { restartApp, takeUpdateOnNextRestart } = await loadRestart();
    takeUpdateOnNextRestart();
    restartApp();
    await runFrame();

    expect(native.reloadAsync).not.toHaveBeenCalled();
    expect(native.reloadAppAsync).toHaveBeenCalledOnce();
  });
});
