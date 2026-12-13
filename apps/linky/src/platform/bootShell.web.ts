import {
  collectBootEnvironment,
  downloadDiagnosticJson,
  readDiagnosticAttempt,
  stringifyDiagnosticValue,
} from "./bootDiagnosticRedaction";

const PANEL_ID = "linky-boot-failure";
const REC_KEY = "linky.boot.shell_recovery_at.v1";
const CUR_KEY = "linky.boot.diagnostics.current.v1";
const PREV_KEY = "linky.boot.diagnostics.previous.v1";
const startedAt = new Date().toISOString();
const cfgMs = Number(Reflect.get(window, "__linkyBootWatchdogMs"));
const watchdogMs = Number.isFinite(cfgMs) && cfgMs > 0 ? cfgMs : 18_000;
let appMounted = false;
let watchdog = 0;

const clearAppCaches = async () => {
  if ("serviceWorker" in navigator)
    await Promise.all(
      (await navigator.serviceWorker.getRegistrations())
        .filter((r) => new URL(r.scope).origin === location.origin)
        .map((r) => r.unregister()),
    );
  if ("caches" in window)
    await Promise.all(
      (await caches.keys())
        .filter((k) => k.includes("workbox") || k.includes("linky"))
        .map((k) => caches.delete(k)),
    );
};

const recoverAndReload = async (requireMarker = false) => {
  let marked = false;
  try {
    const v = String(Date.now());
    sessionStorage.setItem(REC_KEY, v);
    marked = sessionStorage.getItem(REC_KEY) === v;
  } catch {
    marked = false;
  }
  if (requireMarker && !marked) return renderFailure();
  await Promise.race([
    clearAppCaches().catch(() => {}),
    new Promise<void>((r) => window.setTimeout(r, 2_500)),
  ]);
  location.reload();
};

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  css: string,
  text?: string,
) => {
  const n = document.createElement(tag);
  n.style.cssText = css;
  if (text !== undefined) n.textContent = text;
  return n;
};

const renderFailure = () => {
  if (document.getElementById(PANEL_ID)) return;
  const cs = navigator.language.toLowerCase().startsWith("cs");
  const panel = el(
    "div",
    "position:fixed;inset:0;z-index:2147483647;overflow:auto;min-height:100vh;display:grid;place-items:center;padding:24px;background:#070b14;color:#f9fbfc;font-family:system-ui,-apple-system,sans-serif;text-align:center",
  );
  panel.id = PANEL_ID;
  const box = el(
    "div",
    "display:grid;gap:14px;max-width:420px;justify-items:center",
  );
  const btn =
    "border:0;border-radius:12px;padding:12px 18px;font:inherit;font-weight:700;cursor:pointer;";
  const dl = el(
    "button",
    `${btn}background:#1e293b;color:#e2e8f0`,
    cs ? "Stáhnout diagnostiku" : "Download diagnostics",
  );
  dl.type = "button";
  dl.onclick = () =>
    downloadDiagnosticJson({
      collectedAt: new Date().toISOString(),
      currentAttempt: readDiagnosticAttempt(CUR_KEY),
      environment: collectBootEnvironment(),
      previousAttempt: readDiagnosticAttempt(PREV_KEY),
      shell: { startedAt, watchdogMs },
    });
  const retry = el(
    "button",
    `${btn}background:#14b8a6;color:#020617`,
    cs ? "Vyčistit cache a načíst znovu" : "Clear cache and reload",
  );
  retry.type = "button";
  retry.onclick = () => ((retry.disabled = true), void recoverAndReload());
  box.append(
    el(
      "h1",
      "font-size:20px;margin:0",
      cs ? "Aplikaci se nepodařilo spustit" : "The app failed to start",
    ),
    el(
      "p",
      "font-size:14px;line-height:1.5;opacity:.85;margin:0",
      cs
        ? "Načtení trvá příliš dlouho. Obnovené klíče zůstaly uložené. Před dalším pokusem si můžete stáhnout diagnostiku."
        : "Loading is taking too long. Your restored keys remain saved. You can download diagnostics before trying again.",
    ),
    dl,
    retry,
  );
  panel.append(box);
  document.body.append(panel);
};

const armWatchdog = () => {
  window.clearTimeout(watchdog);
  watchdog = window.setTimeout(() => {
    if (appMounted) return;
    let last = 0;
    try {
      const v = Number(sessionStorage.getItem(REC_KEY));
      if (Number.isFinite(v)) last = v;
    } catch {
      // ignore
    }
    if (navigator.onLine !== false && Date.now() - last >= 60_000)
      void recoverAndReload(true);
    else renderFailure();
  }, watchdogMs);
};

if (!document.documentElement.hasAttribute("data-linky-unsupported")) {
  try {
    readDiagnosticAttempt(PREV_KEY);
    const cur = readDiagnosticAttempt(CUR_KEY);
    if (cur !== null) {
      sessionStorage.setItem(PREV_KEY, stringifyDiagnosticValue(cur));
      sessionStorage.removeItem(CUR_KEY);
    }
  } catch {
    // ignore
  }
  armWatchdog();
  window.addEventListener("linky-boot-paused", () =>
    window.clearTimeout(watchdog),
  );
  window.addEventListener("linky-boot-failed", () =>
    window.clearTimeout(watchdog),
  );
  window.addEventListener(
    "linky-boot-resumed",
    () => !appMounted && armWatchdog(),
  );
  window.addEventListener(
    "linky-clear-cache-and-reload",
    () => void recoverAndReload(),
  );
  window.addEventListener(
    "linky-app-mounted",
    () => {
      appMounted = true;
      window.clearTimeout(watchdog);
      try {
        sessionStorage.removeItem(REC_KEY);
      } catch {
        // ignore
      }
    },
    { once: true },
  );
}
