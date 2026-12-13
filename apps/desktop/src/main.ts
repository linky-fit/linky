import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  Notification,
  shell,
  session,
  Tray,
} from "electron";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { desktopChannel } from "./channel";
import { createDockVisibility } from "./dock";
import {
  type AvailableUpdate,
  fetchAvailableUpdate,
  watchForUpdates,
} from "./updater";

const override = process.env.LINKY_DESKTOP_URL;
const { channel, target, appUrl, switchChannel } = desktopChannel(
  app.getPath("userData"),
  override,
);
const fetchUpdate = () => fetchAvailableUpdate(channel, app.getVersion());
const externalProtocols = new Set([
  "http:",
  "https:",
  "mailto:",
  "lightning:",
  "bitcoin:",
  "cashu:",
  "nostr:",
]);

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let availableUpdate: AvailableUpdate | null = null;
// Electron drops click handlers of garbage-collected notifications.
const shownNotifications = new Set<Notification>();
const dock = createDockVisibility(app, app.getPath("userData"));

const showWindow = () => {
  mainWindow ??= createWindow();
  dock.setWindowOpen(true);
  mainWindow.show();
  mainWindow.focus();
};

const hideWindow = () => {
  mainWindow?.hide();
  dock.setWindowOpen(false);
};

const parseUrl = (url: string): URL | null => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

const openExternally = (url: string) => {
  const parsed = parseUrl(url);
  if (parsed && externalProtocols.has(parsed.protocol)) {
    void shell.openExternal(url);
  }
};

const createWindow = () => {
  const window = new BrowserWindow({
    width: 1024,
    height: 820,
    minWidth: 360,
    minHeight: 600,
    show: false,
    title: "Linky",
    titleBarStyle: "hidden",
    backgroundColor: "#0b1222",
    webPreferences: {
      preload: path.join(app.getAppPath(), "dist", "preload.cjs"),
      // Hidden in the tray, the page must keep its relay subscriptions alive.
      backgroundThrottling: false,
    },
  });

  window.on("close", (event) => {
    if (isQuitting) return;
    event.preventDefault();
    hideWindow();
  });
  // A renderer-initiated window.close() destroys the window without "close".
  window.on("closed", () => {
    mainWindow = null;
    dock.setWindowOpen(false);
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternally(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (parseUrl(url)?.origin === appUrl.origin) return;
    event.preventDefault();
    openExternally(url);
  });

  void window.loadURL(appUrl.href);
  return window;
};

const downloadUpdate = ({ downloadUrl }: AvailableUpdate) => {
  void shell.openExternal(downloadUrl);
};

const offerUpdate = (update: AvailableUpdate) => {
  availableUpdate = update;
  refreshTrayMenu();
  notify(
    `Linky ${update.version} is available`,
    "Click to download it, then replace Linky in Applications.",
    () => downloadUpdate(update),
  );
};

const checkForUpdatesManually = async () => {
  try {
    const update = await fetchUpdate();
    if (update) {
      offerUpdate(update);
      return;
    }
    await dialog.showMessageBox({
      message: `Linky ${app.getVersion()} is the latest version.`,
    });
  } catch (error) {
    await dialog.showMessageBox({
      type: "error",
      message: "Could not check for updates.",
      detail: String(error),
    });
  }
};

const updateMenuItem = (): Electron.MenuItemConstructorOptions => {
  const update = availableUpdate;
  return update
    ? {
        label: `Download Linky ${update.version}`,
        click: () => downloadUpdate(update),
      }
    : {
        label: "Check for updates…",
        click: () => void checkForUpdatesManually(),
      };
};

const confirmChannelSwitch = async () => {
  const { response } = await dialog.showMessageBox({
    type: "warning",
    message: `Switch to ${target} and restart Linky?`,
    detail:
      "Production and Nightly use separate local data. Nothing is copied or deleted. You may need your recovery seed to restore on the other channel. Both use the same live services.\n\nThis also changes which desktop updates Linky offers. You install them manually.",
    buttons: [`Switch to ${target}`, "Cancel"],
    defaultId: 1,
    cancelId: 1,
  });
  if (response !== 0) return;
  try {
    switchChannel();
  } catch (error) {
    dialog.showErrorBox("Could not switch channels", String(error));
    return;
  }
  app.relaunch();
  app.quit();
};

const refreshTrayMenu = () => {
  tray?.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: `Linky ${app.getVersion()} (beta) · ${override ? "Development" : channel}`,
        enabled: false,
      },
      { type: "separator" },
      { label: "Open Linky", click: showWindow },
      updateMenuItem(),
      {
        label: `Switch to ${target}…`,
        visible: override === undefined,
        click: () => void confirmChannelSwitch(),
      },
      { type: "separator" },
      {
        label: "Open at login",
        type: "checkbox",
        checked: app.getLoginItemSettings().openAtLogin,
        click: ({ checked }) =>
          app.setLoginItemSettings({ openAtLogin: checked }),
      },
      {
        label: "Show in Dock",
        type: "checkbox",
        checked: dock.showInDock,
        click: ({ checked }) => dock.setShowInDock(checked),
      },
      { type: "separator" },
      { label: "Quit Linky", click: () => app.quit() },
    ]),
  );
};

const notify = (title: string, body: string, onClick: () => void) => {
  const notification = new Notification({ title, body });
  shownNotifications.add(notification);
  notification.on("click", onClick);
  notification.on("close", () => shownNotifications.delete(notification));
  notification.show();
};

// Notifications arrive only while Linky runs, so it starts at login unless the
// user opts out. Outside /Applications the path could be a translocated copy.
const enableOpenAtLoginOnFirstLaunch = () => {
  const marker = path.join(app.getPath("userData"), "open-at-login-defaulted");
  if (!app.isInApplicationsFolder() || existsSync(marker)) return;
  app.setLoginItemSettings({ openAtLogin: true });
  writeFileSync(marker, "");
};

const start = () => {
  enableOpenAtLoginOnFirstLaunch();

  session.defaultSession.setPermissionRequestHandler(
    (_webContents, _permission, callback, { requestingUrl }) => {
      callback(parseUrl(requestingUrl)?.origin === appUrl.origin);
    },
  );

  ipcMain.on("set-badge", (event, count: unknown) => {
    if (event.senderFrame?.origin !== appUrl.origin) return;
    if (!mainWindow || event.sender !== mainWindow.webContents) return;
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0)
      return;
    const label = count === 0 ? "" : String(count);
    app.dock?.setBadge(label);
    tray?.setTitle(label);
  });

  ipcMain.on("notify", (event, title: unknown, body: unknown) => {
    if (event.senderFrame?.origin !== appUrl.origin) return;
    if (typeof title !== "string" || typeof body !== "string") return;
    if (!mainWindow || event.sender !== mainWindow.webContents) return;
    // With background throttling off, Chromium reports even a hidden page as visible.
    if (!app.isHidden() && mainWindow.isVisible() && !mainWindow.isMinimized())
      return;
    notify(title, body, showWindow);
  });

  mainWindow = createWindow();
  if (app.getLoginItemSettings().wasOpenedAtLogin) hideWindow();
  else showWindow();
  tray = new Tray(path.join(app.getAppPath(), "assets", "trayTemplate.png"));
  tray.setToolTip("Linky (beta)");
  refreshTrayMenu();

  if (app.isPackaged) watchForUpdates(fetchUpdate, offerUpdate);
};

if (app.requestSingleInstanceLock()) {
  app.on("second-instance", showWindow);
  app.on("activate", showWindow);
  app.on("before-quit", () => {
    isQuitting = true;
  });
  void app.whenReady().then(start);
} else {
  app.quit();
}
