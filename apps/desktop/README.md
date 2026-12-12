# @linky-fit/desktop

macOS Apple Silicon Electron shell for `https://app.linky.fit` (overrides via `LINKY_DESKTOP_URL`).

- Closing hides to the menu bar so relay subscriptions and notifications stay active; first launch from `/Applications` enables Open at login.
- Exposes `window.linkyDesktop.notify`, sets `--safe-area-top` for the hidden title bar, and checks GitHub Releases every 4 hours for `linky-mac-arm64.dmg`.
- Keep `productName` (`Linky`) and `appId` (`fit.linky.desktop`) stable: they locate local Evolu data (`~/Library/Application Support/Linky`).

```bash
bun run dev           # web app on http://localhost:5290
bun run desktop:dev   # unset ELECTRON_RUN_AS_NODE if running inside Electron
bun run desktop:mac   # ad-hoc signed DMG at apps/desktop/release/linky-mac-arm64.dmg
```
