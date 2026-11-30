import { makeNativeSecrets } from "./nativeSecrets";
import { deviceSecureStore } from "./secureStore.native";

/** The keychain on iOS and the Keystore on Android, as the identity secrets use them. */
export const deviceSecretStore = makeNativeSecrets(deviceSecureStore).store;
