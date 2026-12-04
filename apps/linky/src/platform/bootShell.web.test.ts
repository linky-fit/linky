// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOOT_DIAGNOSTIC_TEST_PHRASES } from "./bootDiagnosticSecrets.fixture";

const RECOVERY_KEY = "linky.boot.shell_recovery_at.v1";
const WATCHDOG_MS = 50;

const startShell = async () => {
  vi.resetModules();
  await import("./bootShell.web");
};

const failurePanel = () =>
  document.querySelector("#linky-boot-failure h1")?.textContent ?? null;

describe("boot shell", () => {
  const reload = vi.fn();
  const unregister = vi.fn(() => Promise.resolve(true));
  const deleteCache = vi.fn<(name: string) => Promise<boolean>>(() =>
    Promise.resolve(true),
  );

  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
    document.body.replaceChildren();
    reload.mockClear();
    unregister.mockClear();
    deleteCache.mockClear();
    Reflect.set(window, "__linkyBootWatchdogMs", WATCHDOG_MS);
    vi.stubGlobal("location", { reload, origin: "https://app.linky.fit" });
    vi.stubGlobal("caches", {
      keys: () =>
        Promise.resolve([
          "workbox-precache-v2-https://app.linky.fit/",
          "linky-runtime-images-v1",
          "other-site-cache",
        ]),
      delete: deleteCache,
    });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        getRegistrations: () =>
          Promise.resolve([{ scope: "https://app.linky.fit/", unregister }]),
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(window, "__linkyBootWatchdogMs");
    Reflect.deleteProperty(navigator, "serviceWorker");
  });

  it("reloads once, past the worker and its caches, when the app does not mount", async () => {
    await startShell();
    await vi.advanceTimersByTimeAsync(WATCHDOG_MS);

    expect(reload).toHaveBeenCalledOnce();
    expect(unregister).toHaveBeenCalledOnce();
    expect(deleteCache.mock.calls.map(([name]) => name)).toEqual([
      "workbox-precache-v2-https://app.linky.fit/",
      "linky-runtime-images-v1",
    ]);
    expect(sessionStorage.getItem(RECOVERY_KEY)).not.toBeNull();
    expect(failurePanel()).toBeNull();
  });

  it("shows the failure panel instead of reloading again after a recent recovery", async () => {
    sessionStorage.setItem(RECOVERY_KEY, String(Date.now()));
    await startShell();
    await vi.advanceTimersByTimeAsync(WATCHDOG_MS * 10);

    expect(reload).not.toHaveBeenCalled();
    expect(failurePanel()).toBe("The app failed to start");
  });

  it("shows the failure panel without reloading when sessionStorage cannot remember a recovery", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage unavailable", "SecurityError");
    });
    await startShell();
    await vi.advanceTimersByTimeAsync(WATCHDOG_MS * 10);

    expect(reload).not.toHaveBeenCalled();
    expect(failurePanel()).toBe("The app failed to start");
    vi.restoreAllMocks();
  });

  it("stands down once the app mounts, and waits while boot is paused", async () => {
    await startShell();
    window.dispatchEvent(new Event("linky-boot-paused"));
    await vi.advanceTimersByTimeAsync(WATCHDOG_MS * 10);
    expect(reload).not.toHaveBeenCalled();

    window.dispatchEvent(new Event("linky-boot-resumed"));
    window.dispatchEvent(new Event("linky-app-mounted"));
    await vi.advanceTimersByTimeAsync(WATCHDOG_MS * 10);
    expect(reload).not.toHaveBeenCalled();
    expect(failurePanel()).toBeNull();
  });

  it("stands down when the browser check finds a bundle this browser cannot parse", async () => {
    await startShell();
    window.dispatchEvent(new Event("linky-browser-unsupported"));
    await vi.advanceTimersByTimeAsync(WATCHDOG_MS * 10);

    expect(reload).not.toHaveBeenCalled();
    expect(unregister).not.toHaveBeenCalled();
    expect(failurePanel()).toBeNull();
  });

  it("stays down for good once a bundle this browser cannot parse was found, whatever boot reports later", async () => {
    await startShell();
    document.documentElement.setAttribute(
      "data-linky-unsupported",
      "bundle-syntax",
    );
    try {
      window.dispatchEvent(new Event("linky-browser-unsupported"));
      window.dispatchEvent(new Event("linky-boot-paused"));
      window.dispatchEvent(new Event("linky-boot-resumed"));
      window.dispatchEvent(new Event("linky-clear-cache-and-reload"));
      await vi.advanceTimersByTimeAsync(WATCHDOG_MS * 10);
    } finally {
      document.documentElement.removeAttribute("data-linky-unsupported");
    }

    expect(reload).not.toHaveBeenCalled();
    expect(unregister).not.toHaveBeenCalled();
    expect(failurePanel()).toBeNull();
  });

  it("touches nothing on a page the browser check refused", async () => {
    sessionStorage.setItem(
      "linky.boot.diagnostics.current.v1",
      JSON.stringify({ currentStage: "init" }),
    );
    const stored = JSON.stringify(sessionStorage);
    document.documentElement.setAttribute(
      "data-linky-unsupported",
      "Promise.withResolvers",
    );
    try {
      await startShell();
      await vi.advanceTimersByTimeAsync(WATCHDOG_MS * 10);
    } finally {
      document.documentElement.removeAttribute("data-linky-unsupported");
    }

    expect(reload).not.toHaveBeenCalled();
    expect(unregister).not.toHaveBeenCalled();
    expect(deleteCache).not.toHaveBeenCalled();
    expect(failurePanel()).toBeNull();
    expect(JSON.stringify(sessionStorage)).toBe(stored);
  });

  it("redacts the attempt it keeps from the page load before", async () => {
    const [phrase = ""] = BOOT_DIAGNOSTIC_TEST_PHRASES;
    const nsec = `nsec1${"q".repeat(58)}`;
    sessionStorage.setItem(
      "linky.boot.diagnostics.current.v1",
      JSON.stringify({
        currentStage: "open-evolu",
        message: `${phrase} ${nsec}`,
      }),
    );
    await startShell();

    const stored = JSON.stringify(sessionStorage);
    expect(stored).toContain("open-evolu");
    expect(stored).toContain("[redacted recovery phrase]");
    expect(stored).not.toContain(nsec);
    expect(stored).not.toContain(phrase.split(" ")[1]);
    expect(
      sessionStorage.getItem("linky.boot.diagnostics.current.v1"),
    ).toBeNull();
  });
});
