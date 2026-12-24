import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { Linking } from "react-native";

export const openSettings = () => {
  reportAppLog({
    tag: "permissions.openSettings",
    summary: "Open app permissions in Settings",
    payload: {},
  });
  void Linking.openSettings().catch(() => undefined);
};
