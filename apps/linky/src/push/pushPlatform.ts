import { useTranslation } from "@linky-fit/linky-core/react/misc";
import { useCallback } from "react";
import * as webPush from "./webPush.web";
import {
  type PushNotificationsSetting,
  type PushSettingOps,
  usePushNotificationsSetting,
} from "./pushShared";
/** The web keeps its Web Push subscription across a sign-out; the service worker drops pushes for an identity the device no longer runs. */
export const forgetPushRegistration: (
  currentNsec: string,
) => Promise<void> = () => Promise.resolve();
declare global {
  interface Window {
    linkyDesktop?: { notify(title: string, body: string): void };
  }
}
export const useLocalNotification = () => {
  const { t } = useTranslation();
  return useCallback(
    async (title: string, body: string, tag?: string) => {
      try {
        if (document.visibilityState === "visible") return;
      } catch {
        // ignore
      }
      if (!("Notification" in globalThis)) return;
      const perm =
        Notification.permission === "default"
          ? await Notification.requestPermission().catch(() => "denied")
          : Notification.permission;
      if (perm !== "granted") return;
      const safeTitle = title.trim() || t("appTitle").trim();
      const safeBody = body.trim();
      if (window.linkyDesktop)
        return window.linkyDesktop.notify(safeTitle, safeBody);
      const opts: NotificationOptions = tag
        ? { body: safeBody, tag }
        : { body: safeBody };
      try {
        if ("serviceWorker" in navigator) {
          const reg = await navigator.serviceWorker.ready.catch(() => null);
          if (reg) return void (await reg.showNotification(safeTitle, opts));
        }
        new Notification(safeTitle, opts);
      } catch {
        // ignore
      }
    },
    [t],
  );
};
const webOps: PushSettingOps = {
  ...webPush,
  isEnabled: async () => {
    if (
      !("Notification" in window) ||
      Notification.permission !== "granted" ||
      !("serviceWorker" in navigator)
    )
      return false;
    const reg = await navigator.serviceWorker.getRegistration();
    return Boolean(reg && (await reg.pushManager.getSubscription()));
  },
};
export const useNotificationsSwitch = (): PushNotificationsSetting | null =>
  usePushNotificationsSetting(webOps);
export const isNotificationsSwitchHidden = (): boolean =>
  window.linkyDesktop !== undefined;
