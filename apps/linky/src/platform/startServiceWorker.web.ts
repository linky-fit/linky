import { Workbox } from "workbox-window";
import {
  handlePwaUpdateAvailable,
  isApplyingPwaUpdate,
  recordPwaControllerChange,
  recordPwaRegistered,
  reloadAfterWalletWork,
} from "./pwaUpdate.web";

export const startServiceWorker = ({ dev }: { readonly dev: boolean }) => {
  if (!("serviceWorker" in navigator))
    return recordPwaRegistered(() => Promise.resolve());
  const wb = new Workbox("/sw.js", { scope: "/", type: "classic" });
  let prompted = false;
  const promptUpdate = () => {
    if (!prompted) {
      prompted = true;
      wb.addEventListener(
        "controlling",
        (e) => e.isUpdate && reloadAfterWalletWork(),
      );
    }
    void handlePwaUpdateAvailable({ applyAtOnce: dev });
  };
  wb.addEventListener("waiting", promptUpdate);
  wb.addEventListener("installed", (e) => {
    if (e.isUpdate === undefined && e.isExternal) promptUpdate();
  });

  const registered = wb.register({ immediate: true }).then(
    (reg) => {
      if (!reg) return;
      const check = () =>
        navigator.onLine !== false && void reg.update().catch(() => {});
      setInterval(check, 30_000);
      window.addEventListener("focus", check);
      window.addEventListener("online", check);
      document.addEventListener(
        "visibilitychange",
        () => document.visibilityState === "visible" && check(),
      );
      if (reg.waiting) void handlePwaUpdateAvailable({ applyAtOnce: dev });
    },
    () => {},
  );
  recordPwaRegistered(async () => (await registered, wb.messageSkipWaiting()));

  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    recordPwaControllerChange();
    if (hadController && !isApplyingPwaUpdate()) reloadAfterWalletWork();
  });
};
