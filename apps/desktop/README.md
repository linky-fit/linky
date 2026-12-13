# @linky-fit/desktop

Beta Electron shell for macOS on Apple Silicon. By default it loads Production at `https://app.linky.fit`, so the web app updates through its service worker as in a browser.

- Closing the window hides it and removes the Dock icon. Linky keeps running in the menu bar so relay subscriptions stay alive and notifications keep arriving. Quit from the menu bar icon or with Cmd+Q.
- "Show in Dock" is on by default and shows the icon only while the window is open. Turn it off in the menu bar to keep the icon hidden even when you reopen Linky. The change takes effect immediately and stays on this Mac.
- The first launch from `/Applications` turns on "Open at login". At login, Linky starts in the menu bar with the window and Dock icon hidden.
- The Dock badge and menu bar count show unread conversations. The page sends the total through `window.linkyDesktop.setBadge`.
- Notifications go through the `window.linkyDesktop.notify` preload bridge, because Electron does not display service worker notifications. Electron has no Web Push service, so the web app hides its push switch here and the running app delivers notifications instead.
- The title bar is hidden; the preload sets `--safe-area-top` so the page's top bar runs under the window buttons, and adds a drag strip there.
- The shell checks GitHub Releases on start and every 4 hours. A newer release with `linky-mac-arm64.dmg` shows a notification and a "Download Linky …" menu item that opens the DMG; the user replaces Linky in Applications.

## Switch channels

Choose **Switch to Nightly…** from Linky’s menu bar icon and confirm the restart. This loads `https://nightly.app.linky.fit` and checks for Nightly desktop updates. Choose **Switch to Production…** to return. The menu shows the selected channel alongside the installed shell version.

Each origin has separate local data. Have your recovery seed ready before switching. You may need to restore on the other origin, which uses the same live services. Switching leaves both origins’ data in place and never copies it.

The web app changes on restart. To change the installed shell too, use **Check for updates…** and install the offered DMG manually, even if the release version looks the same. The channel choice survives replacing the app. A fresh install always starts on Production, even from a Nightly DMG.

## Development

```bash
bun run dev                 # web app on http://localhost:5290
bun run desktop:dev         # shell pointed at it (LINKY_DESKTOP_URL overrides)
```

`LINKY_DESKTOP_URL` takes precedence and hides the channel switch. Run `bun run start` in `apps/desktop` without it to try the hosted channels.

Shells that run inside Electron (T3 Code) export `ELECTRON_RUN_AS_NODE=1`; unset it or Electron starts as plain Node.

## Building

```bash
bun run desktop:mac         # apps/desktop/release/linky-mac-arm64.dmg
```

The version comes from `apps/linky/package.json`. The build is ad-hoc signed and not notarized, so on first launch macOS refuses to open it until the user allows it in System Settings > Privacy & Security > "Open Anyway", and again after each downloaded update.

Developer ID signing and notarization would allow in-place updates (electron-updater) and a clean first launch. They need a "Developer ID Application" certificate and an App Store Connect API key from Apple team `2K8ST4234F`.

## Releases

The `macos` job in `.github/workflows/release-linky.yml` builds the DMG after the release exists and uploads `linky-mac-arm64.dmg` to it. `.github/workflows/ci-desktop.yml` builds it for pull requests that touch `apps/desktop` and keeps the DMG as a workflow artifact.

[Nightly desktop updates](../../docs/releases.md#nightly-desktop-updates) use the separate `desktop-nightly` GitHub prerelease.

The app name and `appId` (`fit.linky.desktop`) decide where Electron keeps the local Evolu data (`~/Library/Application Support/Linky`); renaming either strands existing users' data.
