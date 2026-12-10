import type { SessionState } from "@linky-fit/linky-core/platform/session";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import {
  clearNotificationContext,
  iosAppGroup,
} from "../push/notificationContextFile.native";

/** The keychain item the iOS notification service extension decrypts pushes with; Android's background task reads the identity's own. */
const PUSH_NSEC_KEY = "linky.push_nsec";
const pushNsecOptions: SecureStore.SecureStoreOptions = {
  keychainService: "linky.push",
  accessGroup: iosAppGroup,
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

const mirrorNsec = async (session: SessionState): Promise<void> => {
  if (Platform.OS !== "ios") return;
  if (session._tag === "SignedIn")
    await SecureStore.setItemAsync(
      PUSH_NSEC_KEY,
      session.secrets.nsec,
      pushNsecOptions,
    );
  else await SecureStore.deleteItemAsync(PUSH_NSEC_KEY, pushNsecOptions);
};

/** Keeps what decrypts pushes while the app does not run in step with the session; best effort, as the next start retries. */
export const mirrorPushNsec = (session: SessionState): void => {
  if (session._tag === "SecretsUnavailable") return;
  // The mirror is auxiliary: without it a push shows the push service's generic copy.
  void mirrorNsec(session).catch(() => undefined);
  if (session._tag !== "SignedIn")
    try {
      clearNotificationContext();
    } catch {
      // The next signed-out start tries again.
    }
};
