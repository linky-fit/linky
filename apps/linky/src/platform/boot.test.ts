// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWebLocks } from "../../test/webLocks";
import { BOOT_DIAGNOSTIC_TEST_PHRASES } from "./bootDiagnosticSecrets.fixture";
vi.mock("./config", () => ({ appConfig: { appVersion: "test" } }));
vi.mock("./buildInfo", () => ({ appCommit: "0123abc" }));
const state = vi.hoisted(() => ({
  runs: new Array<{
    readonly setError: (e: unknown) => void;
    readonly dispose: () => Promise<void>;
    disposed: boolean;
  }>(),
  probed: new Array<string>(),
}));
vi.mock("./browserStorage.web", async (orig) => ({
  ...(await orig<typeof import("./browserStorage.web")>()),
  hasEvolu7Database: async (name: string) => (state.probed.push(name), true),
}));
vi.mock("@linky-fit/linky-core/state/session", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linky-core/state/session")>()),
  openSessionEvolu: async () => ({ evolu: { loadQuery: async () => [] } }),
}));
vi.mock("@linky-fit/linksync/evolu", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linksync/evolu")>()),
  awaitDatabaseReady: async () => {},
}));
vi.mock("./browserBoot.web", async (orig) => ({
  ...(await orig<typeof import("./browserBoot.web")>()),
  registerEvoluWorkerProbe: () => {},
  createEvoluRun: () => {
    let error: unknown = null;
    const ls = new Set<() => void>();
    const entry = {
      disposed: false,
      setError: (e: unknown) => {
        error = e;
        for (const l of ls) l();
      },
      dispose: async () => {
        entry.disposed = true;
      },
    };
    state.runs.push(entry);
    return {
      deps: {
        evoluError: {
          get: () => error,
          subscribe: (l: () => void) => (ls.add(l), () => ls.delete(l)),
        },
      },
      [Symbol.asyncDispose]: entry.dispose,
    };
  },
}));
const NSEC = `nsec1${"q".repeat(58)}`;
const CASHU = `cashuA${"a".repeat(40)}`;
const HEX = "ab".repeat(32);
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-linky-unsupported");
  state.runs.length = 0;
  state.probed.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, "__linkyBootWatchdogMs");
  Reflect.deleteProperty(navigator, "serviceWorker");
  Reflect.deleteProperty(navigator, "locks");
});
describe("boot guard, diagnostics, shell, support, and OPFS storage", () => {
  it("redacts secrets, phrases, word arrays and URLs across diagnostics, shell, and browser check", async () => {
    const phrase = BOOT_DIAGNOSTIC_TEST_PHRASES[0] ?? "";
    const words = phrase.toUpperCase().split(" ");
    window.history.replaceState(
      null,
      "",
      `/${encodeURIComponent(phrase)}?token=qsecret#cashuAhash`,
    );
    sessionStorage.setItem(
      "linky.boot.diagnostics.previous.v1",
      JSON.stringify({ currentStage: "import-evolu", words, [phrase]: "bad" }),
    );
    vi.resetModules();
    const diag = (await import("./bootHelpers.web")).makeBootDiagnostics({
      commit: "c",
      version: "v",
    });
    const varied = phrase.toUpperCase().replaceAll(" ", "\n \t");
    const err = Object.assign(
      new Error(
        `restore: ${varied} at https://app.linky.fit/${encodeURIComponent(phrase)}?secret=hidden`,
      ),
      {
        name: phrase,
        stack: `Error: ${phrase}\n    at r (https://app.linky.fit/assets/index.js:1:2)`,
      },
    );
    diag.recordBootStage("await-render-commit");
    diag.recordBootError(new Error(`leak ${NSEC} ${CASHU} ${HEX}`), "test");
    diag.recordBootError(err, varied, `at ${phrase}`);
    diag.recordBootError(
      { words, quoted: words.map((w) => `'${w}'`).join(", ") },
      "restore",
    );
    const report = JSON.stringify(await diag.collectBootDiagnostics());
    for (const out of [
      report,
      diag.formatBootError(err),
      sessionStorage.getItem("linky.boot.diagnostics.current.v1") ?? "",
    ]) {
      expect(out).toContain("[redacted recovery phrase]");
      expect(out.toLowerCase()).not.toContain(phrase.split(" ")[0]);
    }
    for (const m of [
      "[redacted secret key]",
      "[redacted cashu token]",
      "[redacted 32-byte value]",
      "import-evolu",
      "/assets/index.js:1:2",
    ])
      expect(report).toContain(m);
    for (const s of [NSEC, CASHU, HEX, "qsecret", "hash", "hidden"])
      expect(report).not.toContain(s);
    expect(
      (
        sessionStorage.getItem("linky.boot.diagnostics.previous.v1") ?? ""
      ).toLowerCase(),
    ).not.toContain("lilac");
    // Boot shell watchdog + unsupported gate + diagnostics rotation
    vi.useFakeTimers();
    const reload = vi.fn();
    const unregister = vi.fn(async () => true);
    const delCache = vi.fn<(n: string) => Promise<boolean>>(async () => true);
    Reflect.set(window, "__linkyBootWatchdogMs", 50);
    vi.stubGlobal("location", { reload, origin: "https://app.linky.fit" });
    vi.stubGlobal("caches", {
      keys: async () => [
        "workbox-precache-v2",
        "linky-runtime-images-v1",
        "other",
      ],
      delete: delCache,
    });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        getRegistrations: async () => [
          { scope: "https://app.linky.fit/", unregister },
        ],
      },
    });
    sessionStorage.setItem(
      "linky.boot.diagnostics.current.v1",
      JSON.stringify({
        currentStage: "open-evolu",
        message: `${phrase} ${NSEC}`,
      }),
    );
    document.documentElement.setAttribute(
      "data-linky-unsupported",
      "Promise.withResolvers",
    );
    vi.resetModules();
    await import("./bootShell.web");
    await vi.advanceTimersByTimeAsync(200);
    expect([
      reload.mock.calls.length,
      unregister.mock.calls.length,
      delCache.mock.calls.length,
    ]).toEqual([0, 0, 0]);
    document.documentElement.removeAttribute("data-linky-unsupported");
    vi.resetModules();
    await import("./bootShell.web");
    expect(JSON.stringify(sessionStorage)).toContain(
      "[redacted recovery phrase]",
    );
    expect(JSON.stringify(sessionStorage)).not.toContain(NSEC);
    await vi.advanceTimersByTimeAsync(50);
    expect([
      reload.mock.calls.length,
      unregister.mock.calls.length,
      delCache.mock.calls.map(([n]) => n),
    ]).toEqual([1, 1, ["workbox-precache-v2", "linky-runtime-images-v1"]]);
  });
  it("handles Evolu 7 move, wipe locks, worker errors, bfcache, browser seed reveal, and OPFS consent/recovery", async () => {
    const locks = makeWebLocks();
    vi.stubGlobal("navigator", { ...navigator, locks });
    vi.resetModules();
    const guard = await import("./bootGuard");
    const { bootStatus } = await import("../bootStatus");
    const { makeTestAppRegistry, signedInSession } =
      await import("@linky-fit/linky-core/testing/index");
    const seen: string[] = [];
    for (const n of ["linky-boot-paused", "linky-boot-resumed"])
      window.addEventListener(n, () => seen.push(n));
    guard.failBootstrap(new Error(`leak ${NSEC}`));
    expect(JSON.stringify(sessionStorage)).not.toContain(NSEC);
    await guard.openBootEvolu(
      makeTestAppRegistry({ session: signedInSession({ appMnemonic: null }) }),
      false,
    );
    expect([state.probed, seen, bootStatus()._tag]).toEqual([
      ["linky-anon"],
      ["linky-boot-paused", "linky-boot-resumed"],
      "Booting",
    ]);
    state.runs.length = 0;
    const rel = await locks.holdInAnotherTab("linky.walletWork", "shared");
    const wipe = vi.fn(() => Promise.resolve("restart" as const));
    const wiping = guard.holdWalletWorkForWipe(wipe);
    await new Promise((r) => setTimeout(r, 10));
    expect(wipe).not.toHaveBeenCalled();
    rel();
    await expect(wiping).resolves.toBe("restart");
    const never = new Promise<never>(() => {});
    const refused = guard.holdWalletWorkForWipe((s) =>
      s().bound(never, "open"),
    );
    await vi.waitFor(() => expect(state.runs).toHaveLength(1));
    state.runs[0]?.setError({ type: "OtherBuildRunningError" });
    await expect(refused).rejects.toThrow("Could not wipe local database");
    const wf = guard.holdWalletWorkForWipe(async (s) => {
      const { bound } = s();
      await bound(Promise.resolve(), "open");
      return bound(never, "delete");
    });
    await vi.waitFor(() => expect(state.runs).toHaveLength(2));
    state.runs[1]?.setError({
      type: "UnknownError",
      error: { message: "The SharedWorker failed to load." },
    });
    await expect(wf).rejects.toThrow("Could not wipe local database");
    expect(state.runs.map((r) => r.disposed)).toEqual([true, true]);
    const relPay = await locks.holdInAnotherTab("linky.walletWork", "shared");
    const wipe2 = vi.fn(() => Promise.resolve("restart" as const));
    const pending = guard.holdWalletWorkForWipe(wipe2);
    await new Promise((r) => setTimeout(r, 10));
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    window.dispatchEvent(
      new PageTransitionEvent("pagehide", { persisted: true }),
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(reload).not.toHaveBeenCalled();
    window.dispatchEvent(
      new PageTransitionEvent("pageshow", { persisted: true }),
    );
    expect(reload).toHaveBeenCalledOnce();
    relPay();
    expect(wipe2).not.toHaveBeenCalled();
    expect(
      await Promise.race([
        pending.then(
          () => "d",
          () => "d",
        ),
        new Promise((r) => setTimeout(() => r("p"), 20)),
      ]),
    ).toBe("p");
    // Browser support seed reveal
    const SEED = "academic acid acrobat romp chubby ending";
    vi.stubGlobal("LINKY_BUNDLES", ["/_expo/static/js/web/index-c.js"]);
    localStorage.setItem("linky.nostr_slip39_seed", ` ${SEED} `);
    localStorage.setItem("linky.nostr_nsec", NSEC);
    Reflect.deleteProperty(Array, "fromAsync");
    try {
      vi.resetModules();
      await import("./browserSupport.web");
    } finally {
      Object.defineProperty(Array, "fromAsync", {
        configurable: true,
        writable: true,
        value: async () => [],
      });
    }
    const before = JSON.stringify(Object.entries(localStorage).sort());
    const btn = document.querySelector<HTMLButtonElement>(
      "#linky-show-account-secret",
    );
    expect([
      btn?.textContent,
      document.body.textContent.includes(SEED),
    ]).toEqual(["Show recovery seed", false]);
    btn?.click();
    expect([
      document.querySelector("#linky-account-secret")?.textContent,
      document.body.textContent.includes(NSEC),
      JSON.stringify(Object.entries(localStorage).sort()),
    ]).toEqual([SEED, false, before]);
    // OPFS consent & stalled recovery
    const { prepareEvoluWebStorage, shouldUseInMemoryEvoluStorage } =
      await import("./browserStorage.web");
    vi.stubGlobal("navigator", {
      storage: { getDirectory: () => Promise.reject(new Error("unavail")) },
    });
    const c1 = vi.fn(async () => {});
    await prepareEvoluWebStorage({ requestInMemoryConsent: c1 });
    expect([c1.mock.calls, shouldUseInMemoryEvoluStorage()]).toEqual([
      [["unavailable"]],
      true,
    ]);
    const c2 = vi.fn(async () => {});
    await prepareEvoluWebStorage({ requestInMemoryConsent: c2 });
    expect(c2).not.toHaveBeenCalled();
    sessionStorage.clear();
    vi.useFakeTimers();
    let resProbe: (v: unknown) => void = () => {};
    vi.stubGlobal("navigator", {
      storage: { getDirectory: () => new Promise((r) => (resProbe = r)) },
    });
    const stalled = vi.fn(() => new Promise<void>(() => {}));
    const prep = prepareEvoluWebStorage({ requestInMemoryConsent: stalled });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(stalled).toHaveBeenCalledWith("stalled");
    resProbe({});
    await prep;
    expect(shouldUseInMemoryEvoluStorage()).toBe(false);
  });
});
