import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import type { SyncStorage } from "@linky-fit/linky-core/platform/storageKeyValueStore";
import { defaultDatabaseDirectory } from "expo-sqlite";
import { SQLiteStorage, Storage } from "expo-sqlite/kv-store";
import { keepOutOfBackups } from "./backupExclusion";
import { isDeviceOnlyKey } from "./deviceOnlyKeys";

export const DEVICE_ONLY_DIRECTORY = "linky-device-only";

let deviceOnlyTable: SQLiteStorage | null = null;

/** The table for keys that never enter a backup, in a directory kept out of them before its database is opened. */
const deviceOnly = (): SQLiteStorage => {
  if (deviceOnlyTable === null) {
    keepOutOfBackups(`${defaultDatabaseDirectory}/${DEVICE_ONLY_DIRECTORY}`);
    deviceOnlyTable = new SQLiteStorage(`${DEVICE_ONLY_DIRECTORY}/kv.db`);
  }
  return deviceOnlyTable;
};

const tableFor = (key: string): SQLiteStorage =>
  isDeviceOnlyKey(key) ? deviceOnly() : Storage;

/** The app's device-local key-value tables, the native counterpart of localStorage; a refused write throws. */
export const deviceStorage: SyncStorage = {
  getItem: (key) => tableFor(key).getItemSync(key),
  setItem: (key, value) => tableFor(key).setItemSync(key, value),
  removeItem: (key) => void tableFor(key).removeItemSync(key),
  keys: () => [...Storage.getAllKeysSync(), ...deviceOnly().getAllKeysSync()],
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
export const clearDeviceStorage = (): void => {
  deviceOnly().clearSync();
  // Last, as this table holds the sign-out marker that retries an unfinished clear at the next start.
  Storage.clearSync();
};
