import {
  usePushNotificationsSetting,
  type PushNotificationsSetting,
  type PushSettingPlatform,
} from "../platform/usePushNotificationsSetting.web";
import { loadWebPush } from "./webPush.web";

const webPushSetting: PushSettingPlatform = {
  nativePermissionState: null,
  load: loadWebPush,
};

/** The Web Push switch. */
export const useNotificationsSwitch = (): PushNotificationsSetting | null =>
  usePushNotificationsSetting(webPushSetting);

/** The desktop app has no Web Push service; the running app notifies instead. */
export const isNotificationsSwitchHidden = (): boolean =>
  window.linkyDesktop !== undefined;
