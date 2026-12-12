import { Schema as S } from "effect";
import * as E from "electron";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";

const appUrl = new URL(
  process.env.LINKY_DESKTOP_URL ?? "https://app.linky.fit",
);
const extProtos = new Set(
  "http: https: mailto: lightning: bitcoin: cashu: nostr:".split(" "),
);
const Release = S.Struct({
  tag_name: S.String,
  assets: S.Array(S.Struct({ name: S.String, browser_download_url: S.String })),
});
let win: E.BrowserWindow | null = null;
let tray: E.Tray | null = null;
let quitting = false;
let available: { version: string; downloadUrl: string } | null = null;
// Electron drops click handlers of garbage-collected notifications.
const shown = new Set<E.Notification>();

const openExt = (u: string) => {
  const p = URL.parse(u);
  if (p && extProtos.has(p.protocol)) void E.shell.openExternal(u);
};
const notify = (title: string, body: string, onClick: () => void) => {
  const n = new E.Notification({ title, body });
  shown.add(n);
  n.on("click", onClick);
  n.on("close", () => shown.delete(n));
  n.show();
};
async function fetchUpdate() {
  const url = "https://api.github.com/repos/linky-fit/linky/releases/latest";
  const res = await fetch(url, {
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const rel = S.decodeUnknownSync(Release)(await res.json());
  const version = rel.tag_name.replace(/^linky-v/, "");
  const dmg = rel.assets.find((a) => a.name === "linky-mac-arm64.dmg");
  // Numeric collation orders CalVer parts as numbers, so 26.10.1 > 26.9.21.
  const newer =
    version.localeCompare(E.app.getVersion(), "en", { numeric: true }) > 0;
  return dmg && newer
    ? { version, downloadUrl: dmg.browser_download_url }
    : null;
}
function createWindow() {
  const preload = path.join(E.app.getAppPath(), "dist", "preload.cjs");
  const w = new E.BrowserWindow({
    width: 1024,
    height: 820,
    minWidth: 360,
    minHeight: 600,
    show: false,
    title: "Linky",
    titleBarStyle: "hidden",
    backgroundColor: "#0b1222",
    // Hidden in the tray, the page must keep its relay subscriptions alive.
    webPreferences: { preload, backgroundThrottling: false },
  });
  w.on("close", (ev) => {
    if (quitting) return;
    ev.preventDefault();
    w.hide();
    E.app.dock?.hide();
  });
  w.on("closed", () => {
    win = null;
    E.app.dock?.hide();
  });
  w.webContents.setWindowOpenHandler(({ url }) => {
    openExt(url);
    return { action: "deny" };
  });
  w.webContents.on("will-navigate", (ev, url) => {
    if (URL.parse(url)?.origin === appUrl.origin) return;
    ev.preventDefault();
    openExt(url);
  });
  void w.loadURL(appUrl.href);
  return w;
}
const showWin = () => {
  win ??= createWindow();
  void E.app.dock?.show();
  win.show();
  win.focus();
};
const offer = (u: { version: string; downloadUrl: string }) => {
  available = u;
  refreshTray();
  const body = "Click to download it, then replace Linky in Applications.";
  notify(
    `Linky ${u.version} is available`,
    body,
    () => void E.shell.openExternal(u.downloadUrl),
  );
};
async function checkManual() {
  try {
    const u = await fetchUpdate();
    if (u) return offer(u);
    await E.dialog.showMessageBox({
      message: `Linky ${E.app.getVersion()} is the latest version.`,
    });
  } catch (err) {
    await E.dialog.showMessageBox({
      type: "error",
      message: "Could not check for updates.",
      detail: String(err),
    });
  }
}
const refreshTray = () => {
  const u = available;
  const upd: E.MenuItemConstructorOptions = u
    ? {
        label: `Download Linky ${u.version}`,
        click: () => void E.shell.openExternal(u.downloadUrl),
      }
    : { label: "Check for updates…", click: () => void checkManual() };
  const sep: E.MenuItemConstructorOptions = { type: "separator" };
  const login: E.MenuItemConstructorOptions = {
    label: "Open at login",
    type: "checkbox",
    checked: E.app.getLoginItemSettings().openAtLogin,
    click: ({ checked }) =>
      E.app.setLoginItemSettings({ openAtLogin: checked }),
  };
  const items: E.MenuItemConstructorOptions[] = [
    { label: `Linky ${E.app.getVersion()} (beta)`, enabled: false },
    sep,
    { label: "Open Linky", click: showWin },
    upd,
    sep,
    login,
    sep,
    { label: "Quit Linky", click: () => E.app.quit() },
  ];
  tray?.setContextMenu(E.Menu.buildFromTemplate(items));
};
function start() {
  const marker = path.join(
    E.app.getPath("userData"),
    "open-at-login-defaulted",
  );
  if (E.app.isInApplicationsFolder() && !existsSync(marker)) {
    E.app.setLoginItemSettings({ openAtLogin: true });
    writeFileSync(marker, "");
  }
  E.session.defaultSession.setPermissionRequestHandler((_w, _p, cb, d) =>
    cb(URL.parse(d.requestingUrl)?.origin === appUrl.origin),
  );
  E.ipcMain.on("notify", (ev, t: unknown, b: unknown) => {
    const same = ev.senderFrame?.origin === appUrl.origin;
    if (same && typeof t === "string" && typeof b === "string")
      notify(t, b, showWin);
  });
  win = createWindow();
  if (!E.app.getLoginItemSettings().wasOpenedAtLogin) showWin();
  tray = new E.Tray(
    path.join(E.app.getAppPath(), "assets", "trayTemplate.png"),
  );
  tray.setToolTip("Linky (beta)");
  refreshTray();
  if (E.app.isPackaged) {
    let reported: string | null = null;
    const check = () =>
      fetchUpdate().then(
        (u) => {
          if (!u || u.version === reported) return;
          reported = u.version;
          offer(u);
        },
        (e: unknown) => console.warn("[linky][desktop] update check failed", e),
      );
    void check();
    setInterval(() => void check(), 4 * 60 * 60 * 1000);
  }
}
if (E.app.requestSingleInstanceLock()) {
  E.app.on("second-instance", showWin);
  E.app.on("activate", showWin);
  E.app.on("before-quit", () => {
    quitting = true;
  });
  void E.app.whenReady().then(start);
} else E.app.quit();
