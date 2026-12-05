# @linky-fit/linky

The Expo rewrite of Linky for web, iOS and Android, built with expo-router. It never imports from `apps/linky-app`; shared app logic goes into packages.

- Expo CLI runs under Node (`bun run <script>` or `npx expo`), never `bun --bun expo`: Bun's runtime corrupts binaries that prebuild extracts.
- `ios/` and `android/` come from `bun run native:prebuild` and are not committed; native changes go into `app.config.ts` or a config plugin. CocoaPods needs a UTF-8 locale (`LANG=en_US.UTF-8`).
- Local builds use the app id `fit.linky.expo.dev` on both platforms, so they never install over the Capacitor app `fit.linky.app`.
- Run a Release build (Hermes bytecode) before calling native work done: Debug builds hide Hermes compile failures.
- Gradle skips re-bundling when only `packages/` changed, so remove `android/app/build/generated/assets/react` before an Android Release build.
- On the web, Metro bundles `@evolu/web`'s Db and Shared workers itself and serves the sqlite wasm as an asset (`metro.config.cjs`). Production exports must not enable `EXPO_UNSTABLE_TREE_SHAKING`, which drops worker bundles.
- The web build opens the OPFS database the Vite app wrote on the same origin: the Evolu app name, `@evolu/common` version and every `localStorage` key linksync writes must match the Vite app's.
- A platform split is `x.ts` (web) beside `x.native.ts`, so the typecheck reads the web side. Browser implementations the Vite app imports are `src/platform/*.web.ts`, imported by their full `.web` name, and import nothing from the Vite app (lint enforces it).
- The web ports read and write the storage the Vite build wrote on the same origin: its `localStorage` keys, its identity secrets in `localStorage`, its linkshu store and its Evolu database. The phone ports keep the same keys in the expo-sqlite key-value table and the identity secrets in expo-secure-store only.
- `src/installPolyfills.native.ts` runs before any other module on Hermes: it installs react-native-quick-crypto (identity's PBKDF2 and slip39-ts need `crypto.subtle`, slip39-ts at load) and then Evolu's polyfills.
- `.env.development` points `EXPO_PUBLIC_*` at the local stack from `docker-compose.dev.yml`; Release bundles skip it, so pass the variables in the environment, and prebuild with `LINKY_NATIVE_SERVICES=local` so Android Release allows the relay's cleartext `ws://`. The Android emulator reaches the host's relay after `adb reverse tcp:4001 tcp:4001`.

## Web deployment and tests

- `vercel.json` is the web deployment; `server/vercelRoutes.test.ts` reads its routing for every route of `src/navigation/routes.ts`. A rewrite never serves `index.html` for `/api/*`, `/_expo/*`, `/assets/*` or a path with a dot, and `index.html` is never cached. `docker/linky-app/nginx.expo.conf` serves the e2e image the same way.
- `api/` holds the deployment's functions; each is listed in `server/functions.ts` (a test checks), which `scripts/dev.ts` and `scripts/preview.ts` serve them from.
- `e2e/` is the Playwright suite (`bun run e2e expo`, `bun run e2e` for the Vite build); `viteOnly` marks the tests of the Vite app's own internals.

## Screens and navigation

- Every signed-in destination is an entry in `src/navigation/routes.ts`, and its screen is the file under `app/(app)` at the entry's pattern (a test pairs them). Paths keep the Vite app's `#route` shapes, except that a listing takes one segment, so `legacyHash.ts` maps old links by the same table.
- A reload sends the path to whoever serves the page, so every dynamic path segment is a `SaltedId`, a digest keyed by the device's salt (`deviceSalt.ts`), and no destination puts any other value into a path or query. A destination takes the real value (a contact id, a URL, a listing's author and id); `pathOf` salts it, and `legacyHash.ts` salts every value of an old link and copies none.
- Build paths with `pathOf` and move with `useNavigate`'s `push` and `replace`, `openTab` and `goBack` from `src/navigation/navigate.ts`. A screen reads its route with `useRoute(kind)`, which holds the `SaltedId`s and is null when they name nothing, and resolves a param with `useRouteItem(kind, name, items, valueOf)` against the device's own list: it shows its loading state while the list is still loading, and opens its `upOf` destination when nothing matches. `upOf` derives the screen above from the route's `SaltedId`s, so it needs nothing resolved.
- Payment details and secrets (a bank QR payload, an invoice, a lightning address, an on-chain address and amount, a token, a prefill) never go into a destination: the opener puts them in a core atom before `push`, and the screen opened without them, as after a reload, replaces itself with its `upOf` destination.
- A screen renders inside `AppScreen`: it draws the top bar with its title, back on pushed screens and the screen's own `leading` and `trailing` actions, keeps the safe-area edges, and scrolls the body unless `fill` is set.
- Back follows the stack: `goBack` falls back to `upOf` only when nothing is behind the screen. Tab switches replace their history entry, and back on a tab root leaves the app on Android.
- On wide screens a section's list sits beside the stack (`SectionHome` in `src/shell/TabRoot.tsx`); a section's list screen goes there and its tab root shows what to pick.
- Screens read core state with the `@linky-fit/linkstr-react` hooks on `@linky-fit/linky-core` atoms, and copy goes through `useTranslation`.
- `NotBuilt` stands in for every screen not built yet; delete it with the last placeholder.
