import type { PushNotificationsSetting } from "../platform/usePushNotificationsSetting.web";

/** Phones get push in a later stage, so they have no switch yet. */
export const useNotificationsSwitch = (): PushNotificationsSetting | null =>
  null;

export const isNotificationsSwitchHidden = (): boolean => false;
