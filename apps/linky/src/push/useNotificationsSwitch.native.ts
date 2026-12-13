import { nativePushOps } from "./nativePush.native";
import {
  usePushNotificationsSetting,
  type PushNotificationsSetting,
} from "./usePushNotificationsSetting";

export const useNotificationsSwitch = (): PushNotificationsSetting | null =>
  usePushNotificationsSetting(nativePushOps);

export const isNotificationsSwitchHidden = (): boolean => false;
