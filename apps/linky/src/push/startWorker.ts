import { holdUpdatesForWalletWorkInEveryTab } from "../platform/pwaUpdate.web";
import { startServiceWorker } from "../platform/startServiceWorker.web";
import { listenToServiceWorker } from "./workerMessages.web";

// From the entry, so a tap reaching a tab that is still starting waits in the link intake for the session.
listenToServiceWorker();
// Metro's dev server serves no worker; `bun run build` adds it to the export.
if (!__DEV__) startServiceWorker({ dev: false });
holdUpdatesForWalletWorkInEveryTab();
