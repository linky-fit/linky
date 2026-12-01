import { Linking } from "react-native";

/** Opens `url` in the browser, as a login callback expects. */
export const leaveApp = (url: string): void =>
  void Linking.openURL(url).catch(() => {});
