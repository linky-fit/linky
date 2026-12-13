import type { SessionState } from "@linky-fit/linky-core/platform/session";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import {
  clearNotificationContext,
  iosAppGroup,
} from "../push/notificationContextFile.native";

const PUSH_NSEC_KEY = "linky.push_nsec";
const opts: SecureStore.SecureStoreOptions = {
  keychainService: "linky.push",
  accessGroup: iosAppGroup,
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

export const mirrorPushNsec = (session: SessionState): void => {
  if (session._tag === "SecretsUnavailable") return;
  if (Platform.OS === "ios") {
    void (
      session._tag === "SignedIn"
        ? SecureStore.setItemAsync(PUSH_NSEC_KEY, session.secrets.nsec, opts)
        : SecureStore.deleteItemAsync(PUSH_NSEC_KEY, opts)
    ).catch(() => undefined);
  }
  if (session._tag !== "SignedIn") {
    try {
      clearNotificationContext();
    } catch {
      // ignore
    }
  }
};
