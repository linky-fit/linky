# @linky-fit/linky

The Expo rewrite of Linky for web, iOS and Android, built with expo-router. It never imports from `apps/linky-app`; shared app logic goes into packages.

- Expo CLI runs under Node (`bun run <script>` or `npx expo`), never `bun --bun expo`: Bun's runtime corrupts binaries that prebuild extracts.
- `ios/` and `android/` come from `bun run native:prebuild` and are not committed; native changes go into `app.config.ts` or a config plugin. CocoaPods needs a UTF-8 locale (`LANG=en_US.UTF-8`).
- Local builds use the app id `fit.linky.expo.dev` on both platforms, so they never install over the Capacitor app `fit.linky.app`.
- Run a Release build (Hermes bytecode) before calling native work done: Debug builds hide Hermes compile failures.
- On the web, Metro bundles `@evolu/web`'s Db and Shared workers itself and serves the sqlite wasm as an asset (`metro.config.cjs`). Production exports must not enable `EXPO_UNSTABLE_TREE_SHAKING`, which drops worker bundles.
- The web build opens the OPFS database the Vite app wrote on the same origin: the Evolu app name, `@evolu/common` version and every `localStorage` key linksync writes must match the Vite app's.
- A platform split is `x.ts` (web) beside `x.native.ts`, so the typecheck reads the web side. Browser implementations the Vite app imports are `src/platform/*.web.ts`, imported by their full `.web` name, and import nothing from the Vite app (lint enforces it).
- The web ports read and write the storage the Vite build wrote on the same origin: its `localStorage` keys, its identity secrets in `localStorage`, its linkshu store and its Evolu database. The phone ports keep the same keys in the expo-sqlite key-value table and the identity secrets in expo-secure-store only.
- `src/installPolyfills.native.ts` runs before any other module on Hermes: it installs react-native-quick-crypto (identity's PBKDF2 and slip39-ts need `crypto.subtle`, slip39-ts at load) and then Evolu's polyfills.
- `.env.development` points `EXPO_PUBLIC_*` at the local stack from `docker-compose.dev.yml`; Release bundles skip it, so pass the variables in the environment, and prebuild with `LINKY_NATIVE_SERVICES=local` so Android Release allows the relay's cleartext `ws://`. The Android emulator reaches the host's relay after `adb reverse tcp:4001 tcp:4001`.
