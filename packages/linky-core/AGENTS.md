# @linky-fit/linky-core

App logic that `apps/linky-app` and `apps/linky` share, platform-free: platform access goes through the ports in `src/platform/ports.ts`.

- Modules ship as extensionless TypeScript, so only a bundler (Vite, Metro, Vitest) loads them. Code that Node loads natively, such as an app's `vite.config.ts` and the `server/` middleware it imports, cannot import the package: a module that code needs stays in the app.
