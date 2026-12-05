# @linky-fit/linky-core

App logic that `apps/linky-app` and `apps/linky` share, platform-free: platform access goes through the ports in `src/platform/ports.ts`, implemented by each app. React hooks are allowed (`src/react/`); React DOM and React Native are not.

- Modules ship as extensionless TypeScript, so only a bundler (Vite, Metro, Vitest) loads them. Code that Node loads natively, such as an app's `vite.config.ts` and the `server/` middleware it imports, imports the package by type only or by relative path into `src/`.
- State reads the platform from `platformAtom`, which `makeAppRegistry` seeds with the app's `PlatformPorts`; a registry built without it throws on first read. A new port method is shaped by its caller and implemented by every app.
- Wallet state keeps counters, leases, pending quotes and claimed tokens in `kv` and `wallet.keyValueStore` under keys the package fixes; an implementation stores each key and value as given, since a renamed key loses funds.
- Module-level code with no registry gets its platform piece from an install function. Each app calls `installInspectorSink` and `installFallbackLanguage` before anything it renders emits or formats; without them inspector rows are dropped and dates fall back to `en-US`.
- A test that needs `@evolu/web`, jsdom or an app's web ports stays in the app and imports the module from the package; shared fixtures live in `src/testing/`.
