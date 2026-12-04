// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWebLocks } from "../../test/webLocks";

vi.mock("./config", () => ({ appConfig: { appVersion: "test" } }));

const loadGuard = async () => {
  vi.resetModules();
  const guard = await import("./bootGuard");
  const status = await import("../bootStatus");
  return { guard, status: status.bootStatus };
};

const events = () => {
  const seen: string[] = [];
  for (const name of [
    "linky-app-mounted",
    "linky-boot-failed",
    "linky-boot-paused",
    "linky-boot-resumed",
  ])
    window.addEventListener(name, () => seen.push(name));
  return seen;
};

describe("bootGuard", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("shows another tab's hold on the database as the other-tab notice, and any other error as the boot error", async () => {
    const { guard, status } = await loadGuard();
    const seen = events();

    guard.failBootstrap(
      new Error("refused", { cause: { type: "DatabaseHeldError" } }),
    );
    expect(status()._tag).toBe("OtherTab");

    guard.failBootstrap(new Error("broken"));
    expect(status()).toMatchObject({
      _tag: "Failed",
      error: { message: "[stage: module-loaded] broken" },
    });
    expect(seen).toEqual(["linky-boot-failed", "linky-boot-failed"]);
  });

  it("stores a failed boot's error redacted", async () => {
    const { guard } = await loadGuard();
    const nsec = `nsec1${"q".repeat(58)}`;
    const token = `cashuB${"a".repeat(40)}`;

    guard.failBootstrap(new Error(`could not read ${nsec} or ${token}`));

    const stored = JSON.stringify(sessionStorage);
    expect(stored).toContain("[redacted secret key]");
    expect(stored).not.toContain(nsec);
    expect(stored).not.toContain(token);
  });

  it("shows a boot stuck for 15 s with its stage, and nothing once the app mounted", async () => {
    vi.useFakeTimers();
    const { guard, status } = await loadGuard();
    guard.beginBoot();
    guard.recordBootStage("open-evolu");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(status()).toMatchObject({
      _tag: "Failed",
      error: { message: "Boot stuck after 15s at stage: open-evolu" },
    });

    const seen = events();
    guard.signalAppMounted();
    guard.signalAppMounted();
    guard.failBootstrap(new Error("after mount"));
    expect(seen).toEqual(["linky-app-mounted"]);
    expect(status()._tag).toBe("Failed");
  });

  it("asks before a temporary session when device storage is unavailable, and remembers the choice", async () => {
    vi.stubGlobal("navigator", {
      ...navigator,
      storage: {
        getDirectory: () =>
          Promise.reject(new DOMException("", "SecurityError")),
      },
    });
    const { guard, status } = await loadGuard();
    const seen = events();

    const preparing = guard.prepareBootStorage();
    await vi.waitFor(() => expect(status()._tag).toBe("StorageIssue"));
    const asked = status();
    expect(asked).toMatchObject({ issue: "unavailable" });
    expect(seen).toEqual(["linky-boot-paused"]);
    if (asked._tag === "StorageIssue") asked.continueTemporarily();

    await expect(preparing).resolves.toBe(true);
    expect(status()._tag).toBe("Booting");
    expect(seen).toEqual(["linky-boot-paused", "linky-boot-resumed"]);
    expect(sessionStorage.getItem("linky.in_memory_session.v1")).toBe("1");
  });

  it("keeps device storage without asking when it answers", async () => {
    vi.stubGlobal("navigator", {
      ...navigator,
      storage: { getDirectory: () => Promise.resolve({}) },
    });
    const { guard, status } = await loadGuard();

    await expect(guard.prepareBootStorage()).resolves.toBe(false);
    expect(status()._tag).toBe("Booting");
  });

  it("wipes local data only once no tab runs wallet work", async () => {
    const locks = makeWebLocks();
    vi.stubGlobal("navigator", { ...navigator, locks });
    const { guard } = await loadGuard();
    const seen = events();
    const releaseOtherTab = await locks.holdInAnotherTab(
      "linky.walletWork",
      "shared",
    );
    const wipe = vi.fn(() => Promise.resolve("restart" as const));

    const wiping = guard.holdWalletWorkForWipe(wipe);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(wipe).not.toHaveBeenCalled();

    releaseOtherTab();
    await expect(wiping).resolves.toBe("restart");
    expect(seen).toEqual(["linky-boot-paused", "linky-boot-resumed"]);
  });
});
