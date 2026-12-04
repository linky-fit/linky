import { startServiceWorker } from "../platform/startServiceWorker.web";

// Metro's dev server serves no worker; `bun run build` adds it to the export.
if (!__DEV__) startServiceWorker({ dev: false });
