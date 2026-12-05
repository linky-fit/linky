import { Linking } from "react-native";

/** Opens `url` in the browser, as a login callback expects; rejects when no app opens it. */
export const leaveApp = async (url: string): Promise<void> => {
  await Linking.openURL(url);
};
