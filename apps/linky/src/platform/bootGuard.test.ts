// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWebLocks } from "../../test/webLocks";

vi.mock("./config", () => ({ appConfig: { appVersion: "test" } }));
vi.mock("./buildInfo", () => ({ appCommit: "0123abc" }));

/** The wipe's Evolu runs: their error store, as Evolu sets it, and whether each was disposed. */
const evoluRuns = vi.hoisted(() => {
  const runs: Array<{
    readonly setError: (error: unknown) => void;
    readonly dispose: () => Promise<void>;
    disposed: boolean;
  }> = [];
  return runs;
});

const evolu7 = vi.hoisted(() => ({ probed: new Array<string>() }));

vi.mock("./evoluWebStorage.web", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./evoluWebStorage.web")>()),
  hasEvolu7Database: async (name: string) => {
    evolu7.probed.push(name);
    return true;
  },
}));

vi.mock(
  "@linky-fit/linky-core/state/session/evolu",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/state/session/evolu")
    >()),
    openSessionEvolu: async () => ({ evolu: { loadQuery: async () => [] } }),
  }),
);

vi.mock("@linky-fit/linksync/evolu", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linksync/evolu")>()),
  awaitDatabaseReady: async () => {},
}));

vi.mock("./browserEvoluRun.web", () => ({
  registerEvoluWorkerProbe: () => {},
  createEvoluRun: () => {
    let error: unknown = null;
    const listeners = new Set<() => void>();
    const entry = {
      disposed: false,
      setError: (next: unknown) => {
        error = next;
        for (const listener of listeners) listener();
      },
      dispose: async () => {
        entry.disposed = true;
      },
    };
    evoluRuns.push(entry);
    return {
      deps: {
        evoluError: {
          get: () => error,
          subscribe: (listener: () => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        },
      },
      [Symbol.asyncDispose]: entry.dispose,
    };
  },
}));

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

  it("records the build's version and commit", async () => {
    const { guard } = await loadGuard();
    expect(guard.getBootDiagnosticSnapshot().app).toEqual({
      commit: "0123abc",
      version: "test",
    });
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

  describe("on a browser without AbortSignal.any, as Safari before 17.4", () => {
    const any = Reflect.get(AbortSignal, "any");
    beforeEach(() => {
      Reflect.deleteProperty(AbortSignal, "any");
    });
    afterEach(() => {
      Reflect.set(AbortSignal, "any", any);
    });

    it("wipes local data once another tab's wallet work finishes", async () => {
      const locks = makeWebLocks();
      vi.stubGlobal("navigator", { ...navigator, locks });
      const { guard } = await loadGuard();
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
    });

    it("shows the whole message, unredacted, when another tab's payment holds a sign-out past 30 s", async () => {
      vi.useFakeTimers();
      const locks = makeWebLocks();
      vi.stubGlobal("navigator", { ...navigator, locks });
      const { guard } = await loadGuard();
      await locks.holdInAnotherTab("linky.walletWork", "shared");
      const message =
        "A payment in another Linky tab is still running. Let it finish or close that tab. Then reload to finish logging out.";

      const finishing = guard
        .holdWalletWorkForSignOut(async () => {})
        .catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(guard.formatBootError(await finishing).split("\n")[0]).toBe(
        message,
      );
    });

    it("asks to close the other tabs when their wallet work outlasts 30 s", async () => {
      vi.useFakeTimers();
      const locks = makeWebLocks();
      vi.stubGlobal("navigator", { ...navigator, locks });
      const { guard } = await loadGuard();
      await locks.holdInAnotherTab("linky.walletWork", "shared");
      const wipe = vi.fn(() => Promise.resolve("restart" as const));

      const wiping = guard.holdWalletWorkForWipe(wipe);
      const failure = expect(wiping).rejects.toThrow(
        "Close other Linky tabs to finish wiping local storage",
      );
      await vi.advanceTimersByTimeAsync(30_000);
      await failure;
      expect(wipe).not.toHaveBeenCalled();
    });
  });

  describe("a local data wipe that does not finish", () => {
    const setup = async () => {
      evoluRuns.length = 0;
      const locks = makeWebLocks();
      vi.stubGlobal("navigator", { ...navigator, locks });
      const { guard } = await loadGuard();
      const walletWorkCanStart = () =>
        locks.request("linky.walletWork", { mode: "shared" }, () => true);
      return { guard, locks, walletWorkCanStart };
    };
    const never = new Promise<never>(() => {});

    it("fails once its delete has run 90 s, disposes its run and lets wallet work go", async () => {
      vi.useFakeTimers();
      const { guard, walletWorkCanStart } = await setup();

      const wiping = guard.holdWalletWorkForWipe(async (startRun) => {
        const { bound } = startRun();
        await bound(Promise.resolve(), "open");
        return bound(never, "delete");
      });
      const failure = expect(wiping).rejects.toThrow(
        "Timed out wiping local database",
      );
      await vi.advanceTimersByTimeAsync(90_000);
      await failure;

      expect(evoluRuns.map((run) => run.disposed)).toEqual([true]);
      await expect(walletWorkCanStart()).resolves.toBe(true);
    });

    it("fails once its open has run 15 s", async () => {
      vi.useFakeTimers();
      const { guard } = await setup();

      const wiping = guard.holdWalletWorkForWipe((startRun) =>
        startRun().bound(never, "open"),
      );
      const failure = expect(wiping).rejects.toThrow(
        "Timed out opening local database for wipe",
      );
      await vi.advanceTimersByTimeAsync(15_000);
      await failure;
      expect(evoluRuns.map((run) => run.disposed)).toEqual([true]);
    });

    it("fails at once when Evolu refuses the database while it opens, or the worker cannot load while it deletes", async () => {
      const { guard } = await setup();

      const refused = guard.holdWalletWorkForWipe((startRun) =>
        startRun().bound(never, "open"),
      );
      await vi.waitFor(() => expect(evoluRuns).toHaveLength(1));
      evoluRuns[0]?.setError({ type: "OtherBuildRunningError" });
      await expect(refused).rejects.toThrow("Could not wipe local database");

      const workerFailed = guard.holdWalletWorkForWipe(async (startRun) => {
        const { bound } = startRun();
        await bound(Promise.resolve(), "open");
        return bound(never, "delete");
      });
      await vi.waitFor(() => expect(evoluRuns).toHaveLength(2));
      evoluRuns[1]?.setError({
        type: "UnknownError",
        error: { message: "The SharedWorker failed to load." },
      });
      await expect(workerFailed).rejects.toThrow(
        "Could not wipe local database",
      );
      expect(evoluRuns.map((run) => run.disposed)).toEqual([true, true]);
    });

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

    it("stops when the page enters the back-forward cache, and reloads when it is shown again", async () => {
      const { guard } = await setup();

      const wiping = guard.holdWalletWorkForWipe((startRun) =>
        startRun().bound(never, "delete"),
      );
      await vi.waitFor(() => expect(evoluRuns).toHaveLength(1));
      await hidePageThenShow();
      expect(evoluRuns[0]?.disposed).toBe(true);
      expect(await settled(wiping)).toBe("pending");
    });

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

  it("shows the data move for the anonymous Evolu 7 database a session without an app mnemonic opens", async () => {
    evolu7.probed.length = 0;
    const { guard, status } = await loadGuard();
    const { makeTestAppRegistry, signedInSession } =
      await import("@linky-fit/linky-core/testing/appRegistry");
    const seen = events();

    await guard.openBootEvolu(
      makeTestAppRegistry({ session: signedInSession({ appMnemonic: null }) }),
      false,
    );

    expect(evolu7.probed).toEqual(["linky-anon"]);
    expect(seen).toEqual(["linky-boot-paused", "linky-boot-resumed"]);
    expect(status()._tag).toBe("Booting");
  });
});
