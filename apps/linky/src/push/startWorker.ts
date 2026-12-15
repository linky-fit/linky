// Install the web error listeners before boot. Phones load their guard with the UI.
import "../platform/bootGuard";
import { isLogoutPending } from "../platform/logoutWipe.web";
import { holdUpdatesForWalletWorkInEveryTab } from "../platform/pwaUpdate.web";
import { startServiceWorker } from "../platform/startServiceWorker.web";
import { listenToServiceWorker } from "./workerMessages.web";

// A pending sign-out unregisters the worker and erases its caches before this page boots on.
if (!isLogoutPending()) {
  // From the entry, so a tap reaching a tab that is still starting waits in the link intake for the session.
  listenToServiceWorker();
  // Metro's dev server serves no worker; `bun run build` adds it to the export.
  if (!__DEV__) startServiceWorker({ dev: false });
}
holdUpdatesForWalletWorkInEveryTab();
