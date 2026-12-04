import { readPushDebugLog, type PushDebugLogEntry } from "./pushDebugLog.web";
import { safeLocalStorageKeys } from "./browserStorage.web";

export interface PushDebugMessage {
  receivedAtIso: string;
  text: string;
}
export interface PushDebugReport {
  cacheKeys: string[];
  hasPushManager: boolean;
  hasServiceWorker: boolean;
  localStorageKeys: string[];
  notificationPermission: string;
  pushSubscriptionApplicationServerKey: string | null;
  pushSubscriptionEndpoint: string | null;
  pushSubscriptionKeys: {
    hasAuth: boolean;
    hasP256dh: boolean;
  } | null;
  serviceWorkerController: boolean;
  serviceWorkerRegistrations: Array<{
    activeScriptUrl: string | null;
    installingScriptUrl: string | null;
    scope: string;
    waitingScriptUrl: string | null;
  }>;
  storedDebugLog: PushDebugLogEntry[];
}
export const INITIAL_REPORT: PushDebugReport = {
  cacheKeys: [],
  hasPushManager: false,
  hasServiceWorker: false,
  localStorageKeys: [],
  notificationPermission: "unsupported",
  pushSubscriptionApplicationServerKey: null,
  pushSubscriptionEndpoint: null,
  pushSubscriptionKeys: null,
  storedDebugLog: [],
  serviceWorkerController: false,
  serviceWorkerRegistrations: [],
};
export async function resetServiceWorkersAndCaches(): Promise<void> {
  if ("serviceWorker" in navigator) {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(
      registrations.map((registration) => registration.unregister()),
    );
  }
  if ("caches" in globalThis) {
    const cacheKeys = await caches.keys();
    await Promise.all(cacheKeys.map((key) => caches.delete(key)));
  }
}
export async function loadPushDebugReport(): Promise<PushDebugReport> {
  const report: PushDebugReport = {
    ...INITIAL_REPORT,
    hasPushManager: "PushManager" in window,
    hasServiceWorker: "serviceWorker" in navigator,
    localStorageKeys: safeLocalStorageKeys().sort(),
    notificationPermission:
      "Notification" in window ? Notification.permission : "unsupported",
    serviceWorkerController: Boolean(navigator.serviceWorker?.controller),
  };
  if ("caches" in globalThis) {
    try {
      report.cacheKeys = (await caches.keys()).sort();
    } catch {
      report.cacheKeys = [];
    }
  }
  report.storedDebugLog = await readPushDebugLog();
  if (!report.hasServiceWorker) {
    return report;
  }
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    report.serviceWorkerRegistrations = registrations.map((registration) => ({
      activeScriptUrl: registration.active?.scriptURL ?? null,
      installingScriptUrl: registration.installing?.scriptURL ?? null,
      scope: registration.scope,
      waitingScriptUrl: registration.waiting?.scriptURL ?? null,
    }));
    const readyRegistration = await navigator.serviceWorker.ready;
    const subscription = await readyRegistration.pushManager.getSubscription();
    const applicationServerKey = subscription?.options.applicationServerKey;
    report.pushSubscriptionEndpoint = subscription?.endpoint ?? null;
    report.pushSubscriptionApplicationServerKey =
      applicationServerKey === null || applicationServerKey === undefined
        ? null
        : btoa(String.fromCharCode(...new Uint8Array(applicationServerKey)))
            .replace(/\+/g, "-")
            .replace(/\//g, "_")
            .replace(/=+$/g, "");
    report.pushSubscriptionKeys = subscription
      ? {
          hasAuth: Boolean(subscription.getKey("auth")),
          hasP256dh: Boolean(subscription.getKey("p256dh")),
        }
      : null;
  } catch {
    // ignore best-effort debug reads
  }
  return report;
}
