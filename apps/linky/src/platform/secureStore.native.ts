import * as SecureStore from "expo-secure-store";
import type { SecureStoreApi } from "./nativeSecrets";

// Readable in the background after the first unlock, and never restored onto another device.
const options: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

export const deviceSecureStore: SecureStoreApi = {
  getItemAsync: (key) => SecureStore.getItemAsync(key, options),
  setItemAsync: (key, value) => SecureStore.setItemAsync(key, value, options),
  deleteItemAsync: (key) => SecureStore.deleteItemAsync(key, options),
};
