import { hasNotificationPermission, loadNativePush } from "./nativePush.native";
import {
  usePushNotificationsSetting,
  type PushNotificationsSetting,
  type PushSettingPlatform,
} from "./usePushNotificationsSetting";

const nativePushSetting: PushSettingPlatform = {
  nativePermissionState: async () =>
    (await hasNotificationPermission()) ? "granted" : "denied",
  load: loadNativePush,
};

/** The phone's push switch. */
export const useNotificationsSwitch = (): PushNotificationsSetting | null =>
  usePushNotificationsSetting(nativePushSetting);

export const isNotificationsSwitchHidden = (): boolean => false;
