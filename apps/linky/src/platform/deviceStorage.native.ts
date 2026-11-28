import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import type { SyncStorage } from "@linky-fit/linky-core/platform/storageKeyValueStore";
import { Storage } from "expo-sqlite/kv-store";

/** The app's device-local key-value table, the native counterpart of localStorage; a refused write throws. */
export const deviceStorage: SyncStorage = {
  getItem: (key) => Storage.getItemSync(key),
  setItem: (key, value) => Storage.setItemSync(key, value),
  removeItem: (key) => void Storage.removeItemSync(key),
  keys: () => Storage.getAllKeysSync(),
};

const attempt = <A>(read: () => A, fallback: A): A => {
  try {
    return read();
  } catch {
    return fallback;
  }
};

/** `deviceStorage` as the key-value port, which swallows storage failures. */
export const deviceKv: KeyValuePort = {
  getItem: (key) => attempt(() => deviceStorage.getItem(key), null),
  setItem: (key, value) =>
    attempt(() => deviceStorage.setItem(key, value), undefined),
  removeItem: (key) => attempt(() => deviceStorage.removeItem(key), undefined),
  keys: () => attempt(() => deviceStorage.keys(), []),
  trySetItem: (key, value) =>
    attempt(() => {
      deviceStorage.setItem(key, value);
      return true;
    }, false),
};

/** Deletes every device-local entry, wallet state included. */
export const clearDeviceStorage = (): void => void Storage.clearSync();
