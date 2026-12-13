import { Schema } from "effect";
import Constants from "expo-constants";
import { File, Paths } from "expo-file-system";
import { Platform } from "react-native";
import { NotificationContext } from "./pushedNotification";

/** The App Group the iOS app shares with its notification service extension, named as app.config.ts names it. */
export const iosAppGroup = `group.${Constants.expoConfig?.ios?.bundleIdentifier ?? ""}`;

/** The file name the notification service extension reads. */
const CONTEXT_FILE_NAME = "linky.notification-context.json";

const NotificationContextJson = Schema.fromJsonString(NotificationContext);
const encodeContext = Schema.encodeSync(NotificationContextJson);
const decodeContext = Schema.decodeUnknownOption(NotificationContextJson);

export const notificationFile = (name: string): File | null => {
  const directory =
    Platform.OS === "ios"
      ? Paths.appleSharedContainers[iosAppGroup]
      : Paths.document;
  return directory === undefined ? null : new File(directory, name);
};

export const writeNotificationContext = async (
  context: NotificationContext,
): Promise<void> => {
  await notificationFile(CONTEXT_FILE_NAME)?.write(encodeContext(context));
};

export const readNotificationContext =
  async (): Promise<NotificationContext | null> => {
    const file = notificationFile(CONTEXT_FILE_NAME);
    if (file === null || !file.exists) return null;
    const decoded = decodeContext(await file.text());
    return decoded._tag === "Some" ? decoded.value : null;
  };

export const clearNotificationContext = (): void => {
  const file = notificationFile(CONTEXT_FILE_NAME);
  if (file?.exists) file.delete();
};
