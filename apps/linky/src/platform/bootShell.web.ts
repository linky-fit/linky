import {
  redactDiagnosticText,
  stringifyDiagnosticValue,
} from "./bootDiagnosticRedaction.web";

/*
 * The Expo web build's HTML shell, the Vite app's inline script in
 * apps/linky-app/index.html: scripts/buildBootShell.ts inlines it into the
 * exported index.html, so it runs even when the app's bundle never loads. A
 * boot that does not mount within the watchdog reloads once, after removing
 * the service worker and the caches so the reload fetches the app again; a
 * second failure, or one without sessionStorage to remember the first, shows
 * the failure panel with the redacted diagnostics. Unlike the Vite shell, the
 * panel covers the page instead of replacing #root, which React owns.
 */

const FAILURE_PANEL_ID = "linky-boot-failure";

const recoveryKey = "linky.boot.shell_recovery_at.v1";
const currentDiagnosticsKey = "linky.boot.diagnostics.current.v1";
const previousDiagnosticsKey = "linky.boot.diagnostics.previous.v1";
const defaultWatchdogMs = 18_000;
const retryCooldownMs = 60_000;
const shellStartedAt = new Date().toISOString();
const configuredWatchdogMs = Number(
  Reflect.get(window, "__linkyBootWatchdogMs"),
);
const watchdogMs =
  Number.isFinite(configuredWatchdogMs) && configuredWatchdogMs > 0
    ? configuredWatchdogMs
    : defaultWatchdogMs;
let appMounted = false;

const readLastRecoveryAt = () => {
  try {
    const value = Number(sessionStorage.getItem(recoveryKey));
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
};

const markRecoveryAttempt = () => {
  try {
    const value = String(Date.now());
    sessionStorage.setItem(recoveryKey, value);
    return sessionStorage.getItem(recoveryKey) === value;
  } catch {
    return false;
  }
};

// Rotated here rather than in the app bundle so the previous attempt
// survives a reload whose bundle never loads.
const retainPreviousDiagnosticAttempt = () => {
  try {
    readDiagnosticAttempt(previousDiagnosticsKey);
    const current = readDiagnosticAttempt(currentDiagnosticsKey);
    if (current === null) return;
    sessionStorage.setItem(
      previousDiagnosticsKey,
      stringifyDiagnosticValue(current),
    );
    sessionStorage.removeItem(currentDiagnosticsKey);
  } catch {
    // ignore storage failures
  }
};

const readDiagnosticAttempt = (key: string): unknown => {
  try {
    const stored = sessionStorage.getItem(key);
    if (stored === null) return null;
    const sanitized = stringifyDiagnosticValue(JSON.parse(stored));
    sessionStorage.setItem(key, sanitized);
    return JSON.parse(sanitized);
  } catch {
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Storage may be unavailable.
    }
    return null;
  }
};

const downloadBootDiagnostics = () => {
  const report = {
    collectedAt: new Date().toISOString(),
    currentAttempt: readDiagnosticAttempt(currentDiagnosticsKey),
    environment: {
      displayModeStandalone:
        typeof matchMedia === "function" &&
        matchMedia("(display-mode: standalone)").matches,
      documentVisibility: document.visibilityState,
      features: {
        broadcastChannel: typeof BroadcastChannel !== "undefined",
        cacheStorage: "caches" in window,
        indexedDb: "indexedDB" in window,
        locks: Boolean(navigator.locks),
        opfs: typeof navigator.storage?.getDirectory === "function",
        serviceWorker: "serviceWorker" in navigator,
        worker: typeof Worker !== "undefined",
      },
      language: redactDiagnosticText(navigator.language),
      online: typeof navigator.onLine === "boolean" ? navigator.onLine : null,
      page: {
        origin: location.origin,
        pathname: redactDiagnosticText(location.pathname),
      },
      screen: {
        devicePixelRatio,
        height: screen.height,
        viewportHeight: innerHeight,
        viewportWidth: innerWidth,
        width: screen.width,
      },
      secureContext:
        typeof isSecureContext === "boolean" ? isSecureContext : null,
      userAgent: redactDiagnosticText(navigator.userAgent),
    },
    previousAttempt: readDiagnosticAttempt(previousDiagnosticsKey),
    shell: {
      startedAt: shellStartedAt,
      watchdogMs,
    },
  };
  const blob = new Blob([stringifyDiagnosticValue(report)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `linky-boot-diagnostics-${new Date()
    .toISOString()
    .replace(/[:.]/g, "-")}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
};

const clearAppCaches = async () => {
  if ("serviceWorker" in navigator) {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(
      registrations
        .filter(
          (registration) =>
            new URL(registration.scope).origin === location.origin,
        )
        .map((registration) => registration.unregister()),
    );
  }

  if ("caches" in window) {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.includes("workbox") || key.includes("linky"))
        .map((key) => caches.delete(key)),
    );
  }
};

// The browser check (browserSupport.web.ts) marks a page whose browser the app cannot run in; nothing may reload or touch it from then on.
const browserUnsupported = () =>
  document.documentElement.hasAttribute("data-linky-unsupported");

const recoverAndReload = async (requireRecoveryMarker = false) => {
  if (browserUnsupported()) return;
  const recoveryWasMarked = markRecoveryAttempt();
  if (requireRecoveryMarker && !recoveryWasMarked) {
    renderBootFailure();
    return;
  }
  await Promise.race([
    clearAppCaches().catch(() => undefined),
    new Promise<void>((resolve) => window.setTimeout(resolve, 2_500)),
  ]);
  location.reload();
};

const renderBootFailure = () => {
  if (document.getElementById(FAILURE_PANEL_ID)) return;
  const isCzech = navigator.language.toLowerCase().startsWith("cs");
  const panel = document.createElement("div");
  panel.id = FAILURE_PANEL_ID;
  panel.style.cssText =
    "position:fixed;inset:0;z-index:2147483647;overflow:auto;min-height:100vh;display:grid;place-items:center;padding:24px;background:#070b14;color:#f9fbfc;font-family:system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;text-align:center";

  const content = document.createElement("div");
  content.style.cssText =
    "display:grid;gap:14px;max-width:420px;justify-items:center";

  const title = document.createElement("h1");
  title.style.cssText = "font-size:20px;margin:0";
  title.textContent = isCzech
    ? "Aplikaci se nepodařilo spustit"
    : "The app failed to start";

  const description = document.createElement("p");
  description.style.cssText =
    "font-size:14px;line-height:1.5;opacity:.85;margin:0";
  description.textContent = isCzech
    ? "Načtení trvá příliš dlouho. Obnovené klíče zůstaly uložené. Před dalším pokusem si můžete stáhnout diagnostiku."
    : "Loading is taking too long. Your restored keys remain saved. You can download diagnostics before trying again.";

  const download = document.createElement("button");
  download.type = "button";
  download.style.cssText =
    "border:0;border-radius:12px;padding:12px 18px;background:#1e293b;color:#e2e8f0;font:inherit;font-weight:700;cursor:pointer";
  download.textContent = isCzech
    ? "Stáhnout diagnostiku"
    : "Download diagnostics";
  download.addEventListener("click", downloadBootDiagnostics);

  const retry = document.createElement("button");
  retry.type = "button";
  retry.style.cssText =
    "border:0;border-radius:12px;padding:12px 18px;background:#14b8a6;color:#020617;font:inherit;font-weight:700;cursor:pointer";
  retry.textContent = isCzech
    ? "Vyčistit cache a načíst znovu"
    : "Clear cache and reload";
  retry.addEventListener("click", () => {
    retry.disabled = true;
    void recoverAndReload();
  });

  content.append(title, description, download, retry);
  panel.append(content);
  document.body.append(panel);
};

let watchdog = 0;
const armWatchdog = () => {
  window.clearTimeout(watchdog);
  if (browserUnsupported()) return;
  watchdog = window.setTimeout(() => {
    if (appMounted || browserUnsupported()) return;

    const recoveryWasRecent =
      Date.now() - readLastRecoveryAt() < retryCooldownMs;
    if (navigator.onLine !== false && !recoveryWasRecent) {
      void recoverAndReload(true);
      return;
    }
    renderBootFailure();
  }, watchdogMs);
};

const startBootShell = () => {
  retainPreviousDiagnosticAttempt();
  armWatchdog();

  // Boot may pause on a user decision (temporary-session consent when
  // device storage is unavailable) or while Evolu moves the Evolu 7
  // database in, which a reload would roll back; don't reload meanwhile.
  window.addEventListener("linky-boot-paused", () => {
    window.clearTimeout(watchdog);
  });
  window.addEventListener("linky-boot-resumed", () => {
    if (!appMounted) armWatchdog();
  });

  window.addEventListener("linky-boot-failed", () => {
    window.clearTimeout(watchdog);
  });

  // The browser check found a bundle this browser cannot parse and shows the update message instead.
  window.addEventListener("linky-browser-unsupported", () => {
    window.clearTimeout(watchdog);
  });

  window.addEventListener("linky-clear-cache-and-reload", () => {
    void recoverAndReload();
  });

  window.addEventListener(
    "linky-app-mounted",
    () => {
      appMounted = true;
      window.clearTimeout(watchdog);
      try {
        sessionStorage.removeItem(recoveryKey);
      } catch {
        // ignore storage failures
      }
    },
    { once: true },
  );
};

if (!browserUnsupported()) startBootShell();
