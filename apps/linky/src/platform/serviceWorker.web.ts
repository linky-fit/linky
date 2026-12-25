import { Workbox } from "workbox-window";
import { reloadAfterWalletWork } from "./pwaUpdate.web";

// vite-plugin-pwa serves the development worker as an ES module under its own
// name; the build bundles it into one classic script. A changed type counts as
// an update, so production keeps the type existing installs registered.
const workerOf = (dev: boolean) =>
  dev
    ? { url: "/dev-sw.js?dev-sw", type: "module" as const }
    : { url: "/sw.js", type: "classic" as const };

let registering = false;
let registered: ServiceWorkerRegistration | undefined;

/** Whether the browser still downloads its first copy of the app, so this page loads its own files over the network. */
export const isDownloadingFirstCopy = (): boolean =>
  (registering || Boolean(registered?.installing)) &&
  navigator.serviceWorker.controller === null;

interface RegisterServiceWorkerOptions {
  /** The Vite dev server's worker instead of the build's. */
  readonly dev: boolean;
  readonly onNeedRefresh: () => void;
  readonly onOfflineReady: () => void;
  readonly onRegistered: (
    swUrl: string,
    registration: ServiceWorkerRegistration | undefined,
  ) => void;
  readonly onRegisterError: (error: unknown) => void;
}

/**
 * Registers the service worker in prompt mode: a waiting update calls
 * `onNeedRefresh`, and the returned function activates it. The page reloads
 * once the new worker takes control.
 */
export const registerServiceWorker = ({
  dev,
  onNeedRefresh,
  onOfflineReady,
  onRegistered,
  onRegisterError,
}: RegisterServiceWorkerOptions): (() => Promise<void>) => {
  if (!("serviceWorker" in navigator)) return () => Promise.resolve();

  const { url: swUrl, type } = workerOf(dev);
  const workbox = new Workbox(swUrl, { scope: "/", type });
  let updatePrompted = false;
  const promptUpdate = () => {
    if (!updatePrompted) {
      updatePrompted = true;
      workbox.addEventListener("controlling", (event) => {
        if (event.isUpdate) reloadAfterWalletWork();
      });
    }
    onNeedRefresh();
  };
  workbox.addEventListener("waiting", promptUpdate);
  workbox.addEventListener("installed", (event) => {
    // A worker installed by another tab reports isExternal instead of isUpdate.
    if (event.isUpdate === undefined && event.isExternal) promptUpdate();
    else if (!event.isUpdate && !updatePrompted) onOfflineReady();
  });

  registering = true;
  const registration = workbox
    .register({ immediate: true })
    .finally(() => {
      registering = false;
    })
    .then((current) => {
      registered = current;
      onRegistered(swUrl, current);
    }, onRegisterError);
  return async () => {
    await registration;
    workbox.messageSkipWaiting();
  };
};

/** Checks registered service workers for updates, then reloads the app. */
export const updateAndReloadApp = async (): Promise<void> => {
  if ("serviceWorker" in navigator) {
    try {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.allSettled(
        registrations.map((registration) => registration.update()),
      );
    } catch {
      // Reload anyway even if the service worker update check fails.
    }
  }

  window.location.reload();
};
