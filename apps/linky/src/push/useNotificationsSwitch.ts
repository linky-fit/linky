import * as webPush from "../platform/webPush.web";
import {
  usePushNotificationsSetting,
  type PushNotificationsSetting,
  type PushSettingOps,
} from "./usePushNotificationsSetting";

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
