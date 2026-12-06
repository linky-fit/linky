import * as Notifications from "expo-notifications";
import { AppState } from "react-native";
import { deviceKv } from "../platform/deviceStorage.native";
import {
  ANDROID_CHANNEL_ID,
  hasNotificationPermission,
} from "./nativePush.native";
import { arePushNotificationsDisabledByUser } from "./pushServer";

/** Notifies at once of what the running app received while in the background, unless the user turned notifications off; the tag replaces an earlier notification with the same tag. */
const showLocalNotification = async (
  title: string,
  body: string,
  tag?: string,
): Promise<void> => {
  if (
    AppState.currentState === "active" ||
    arePushNotificationsDisabledByUser(deviceKv)
  )
    return;
  if (!(await hasNotificationPermission())) return;
  await Notifications.scheduleNotificationAsync({
    ...(tag === undefined ? {} : { identifier: tag }),
    content: { title, body },
    trigger: { channelId: ANDROID_CHANNEL_ID },
  });
};

export const useLocalNotification = () => showLocalNotification;
