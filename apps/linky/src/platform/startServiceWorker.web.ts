import { appendPushDebugLog } from "./pushDebugLog.web";
import {
  handlePwaUpdateAvailable,
  isApplyingPwaUpdate,
  recordPwaControllerChange,
  recordPwaRegistered,
  reloadAfterWalletWork,
} from "./pwaUpdate.web";
import { registerServiceWorker } from "./serviceWorker.web";

/**
 * Registers the service worker as the page starts, checks for updates and
 * reloads the page once an update accepted in any tab takes control.
 */
export const startServiceWorker = ({ dev }: { readonly dev: boolean }) => {
  const updateSW = registerServiceWorker({
    dev,
    onOfflineReady() {
      appendPushDebugLog("client", "pwa offline ready");
    },
    onNeedRefresh() {
      appendPushDebugLog("client", "pwa update available");
      void handlePwaUpdateAvailable({ applyAtOnce: dev });
    },
    onRegistered(swUrl, registration) {
      appendPushDebugLog("client", "pwa sw registered", {
        hasActive: Boolean(registration?.active),
        hasInstalling: Boolean(registration?.installing),
        hasWaiting: Boolean(registration?.waiting),
        scope: registration?.scope ?? null,
        swUrl,
      });

      // Workbox does not poll for SW updates. Trigger manual update checks
      // on a 30s interval plus on focus/visibility/online so an update is
      // noticed shortly after a deploy. Detected waiting workers fire the
      // onNeedRefresh callback above, which either auto-applies the update
      // (fresh untouched single-tab load) or shows the prompt banner.
      if (!registration) return;
      const checkForUpdate = () => {
        if (
          typeof navigator !== "undefined" &&
          "onLine" in navigator &&
          navigator.onLine === false
        ) {
          return;
        }
        void registration.update().catch((error) => {
          appendPushDebugLog("client", "pwa sw update check failed", { error });
        });
      };
      setInterval(checkForUpdate, 30_000);
      if (typeof window !== "undefined") {
        window.addEventListener("focus", checkForUpdate);
        window.addEventListener("online", checkForUpdate);
      }
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") checkForUpdate();
        });
      }
      if (registration.waiting) {
        appendPushDebugLog(
          "client",
          "pwa waiting worker present at registration",
        );
        void handlePwaUpdateAvailable({ applyAtOnce: dev });
      }
    },
    onRegisterError(error) {
      appendPushDebugLog("client", "pwa sw register error", { error });
    },
  });
  recordPwaRegistered(updateSW);

  if ("serviceWorker" in navigator) {
    const hadControllerAtLoad = Boolean(navigator.serviceWorker.controller);
    appendPushDebugLog("client", "pwa controller snapshot", {
      hasController: hadControllerAtLoad,
    });

    navigator.serviceWorker.addEventListener("message", (event) => {
      appendPushDebugLog("client", "pwa sw message", {
        data: event.data,
      });
    });

    navigator.serviceWorker.addEventListener("controllerchange", () => {
      recordPwaControllerChange();
      appendPushDebugLog("client", "pwa controller change", {
        hasController: Boolean(navigator.serviceWorker.controller),
      });
      // An update accepted in another tab activated a new SW for every tab.
      // Reload so this tab doesn't keep running old assets against the new
      // SW's purged precache. Skipped on first install (no controller at
      // load) and in the tab that initiated the update (it reloads itself).
      if (hadControllerAtLoad && !isApplyingPwaUpdate()) {
        reloadAfterWalletWork();
      }
    });

    void navigator.serviceWorker.ready
      .then(async (reg) => {
        appendPushDebugLog("client", "pwa sw ready", {
          hasActive: Boolean(reg.active),
          scope: reg.scope,
        });

        if ("caches" in globalThis) {
          const keys = await caches.keys();
          const relevant = keys.filter(
            (k) => k.includes("workbox") || k.includes("linky"),
          );
          appendPushDebugLog("client", "pwa cache keys", {
            keys: relevant,
          });
        }
      })
      .catch((error) => {
        appendPushDebugLog("client", "pwa sw ready error", { error });
      });
  }
};
