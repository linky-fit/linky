// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWebLocks } from "../../test/webLocks";
// Transforms the module graph before the first test's timeout starts; each test still loads its own copy.
import "./bootGuard";

const download = vi.hoisted(() => ({ running: false }));

vi.mock("./serviceWorker.web", () => ({
  isDownloadingFirstCopy: () => download.running,
}));
vi.mock("./config", () => ({ appConfig: { appVersion: "test" } }));
vi.mock("./buildInfo", () => ({ appCommit: "0123abc" }));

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
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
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

  it("leaves the shell's watchdog on for an error before the app can show one", async () => {
    const { guard } = await loadGuard();
    const seen = events();

    guard.failBoot(new Error("root layout did not load"), "window-error");
    expect(seen).toEqual([]);

    guard.beginBoot();
    guard.failBoot(new Error("no database"), "bootstrap-catch");
    expect(seen).toEqual(["linky-boot-failed"]);
  });

  it.each([
    { downloadEndsAfterMs: 0, failsAfterMs: 15_000 },
    { downloadEndsAfterMs: 40_000, failsAfterMs: 45_000 },
    { downloadEndsAfterMs: Infinity, failsAfterMs: 120_000 },
  ])(
    "shows a hung boot's error after $failsAfterMs ms when the first download ends after $downloadEndsAfterMs ms",
    async ({ downloadEndsAfterMs, failsAfterMs }) => {
      const { guard, status } = await loadGuard();
      vi.useFakeTimers();
      vi.spyOn(performance, "now").mockImplementation(() => Date.now());
      vi.setSystemTime(0);
      download.running = downloadEndsAfterMs > 0;
      if (Number.isFinite(downloadEndsAfterMs))
        setTimeout(() => (download.running = false), downloadEndsAfterMs);

      guard.beginBoot();
      await vi.advanceTimersByTimeAsync(failsAfterMs - 1);
      expect(status()._tag).toBe("Booting");
      await vi.advanceTimersByTimeAsync(1);
      expect(status()._tag).toBe("Failed");
    },
  );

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

  describe("a local data wipe that does not finish", () => {
    const setup = async () => {
      const locks = makeWebLocks();
      vi.stubGlobal("navigator", { ...navigator, locks });
      const { guard } = await loadGuard();
      const walletWorkCanStart = () =>
        locks.request("linky.walletWork", { mode: "shared" }, () => true);
      return { guard, locks, walletWorkCanStart };
    };

    const hidePageThenShow = async () => {
      const reload = vi.fn();
      vi.stubGlobal("location", { ...window.location, reload });
      window.dispatchEvent(
        new PageTransitionEvent("pagehide", { persisted: true }),
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(reload).not.toHaveBeenCalled();
      window.dispatchEvent(
        new PageTransitionEvent("pageshow", { persisted: true }),
      );
      expect(reload).toHaveBeenCalledOnce();
    };
    const settled = <T>(work: Promise<T>) =>
      Promise.race([
        work.then(
          () => "settled",
          () => "settled",
        ),
        new Promise((resolve) => setTimeout(() => resolve("pending"), 20)),
      ]);

    it("drops its queued lock requests when the page enters the back-forward cache while another tab pays", async () => {
      const { guard, locks, walletWorkCanStart } = await setup();
      const releasePayment = await locks.holdInAnotherTab(
        "linky.walletWork",
        "shared",
      );
      const wipe = vi.fn(() => Promise.resolve("restart" as const));

      const wiping = guard.holdWalletWorkForWipe(wipe);
      await new Promise((resolve) => setTimeout(resolve, 10));
      await hidePageThenShow();
      releasePayment();

      await expect(walletWorkCanStart()).resolves.toBe(true);
      expect(wipe).not.toHaveBeenCalled();
      expect(await settled(wiping)).toBe("pending");
    });
  });
});
