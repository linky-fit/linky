import { Schema } from "effect";
import Constants from "expo-constants";
import { File, Paths } from "expo-file-system";
import { Platform } from "react-native";
import { NotificationContext } from "./pushedNotification";

export const iosAppGroup = `group.${Constants.expoConfig?.ios?.bundleIdentifier ?? ""}`;
const Json = Schema.fromJsonString(NotificationContext);
const encode = Schema.encodeSync(Json);
const decode = Schema.decodeUnknownOption(Json);

const file = (): File | null => {
  const dir =
    Platform.OS === "ios"
      ? Paths.appleSharedContainers[iosAppGroup]
      : Paths.document;
  return dir ? new File(dir, "linky.notification-context.json") : null;
};

export const writeNotificationContext = async (ctx: NotificationContext) =>
  void (await file()?.write(encode(ctx)));

export const readNotificationContext =
  async (): Promise<NotificationContext | null> => {
    const f = file();
    if (!f?.exists) return null;
    const d = decode(await f.text());
    return d._tag === "Some" ? d.value : null;
  };

export const clearNotificationContext = () => {
  const f = file();
  if (f?.exists) f.delete();
};
