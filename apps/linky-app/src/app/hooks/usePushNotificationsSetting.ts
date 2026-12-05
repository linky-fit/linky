import {
  usePushNotificationsSetting as usePushSetting,
  type PushNotificationsSetting,
  type PushSettingPlatform,
} from "@linky-fit/linky/platform/usePushNotificationsSetting.web";
import { getNativeNotificationPermissionState } from "../../platform/nativeBridge";
import { isNativePlatform } from "../../platform/runtime";

const platform: PushSettingPlatform = {
  get nativePermissionState() {
    return isNativePlatform() ? getNativeNotificationPermissionState : null;
  },
  load: () => import("../../utils/pushNotifications"),
};

/** The push notification switch shared by Advanced settings and Proxy payments. */
export const usePushNotificationsSetting = (): PushNotificationsSetting =>
  usePushSetting(platform);
