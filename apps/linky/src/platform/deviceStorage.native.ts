import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import type { SyncStorage } from "@linky-fit/linky-core/platform/storageKeyValueStore";
import { Storage } from "expo-sqlite/kv-store";

// Read-through cache for the synchronous SQLite KV store so repeated reads and
// unchanged writes stay in memory instead of crossing the JSI/SQLite bridge.
const cache = new Map<string, string | null>();

/** The app's device-local key-value table, the native counterpart of localStorage; a refused write throws. */
export const deviceStorage: SyncStorage = {
  getItem: (key) => {
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    const value = Storage.getItemSync(key);
    cache.set(key, value);
    return value;
  },
  setItem: (key, value) => {
    if (cache.get(key) === value) return;
    Storage.setItemSync(key, value);
    cache.set(key, value);
  },
  removeItem: (key) => {
    if (cache.has(key) && cache.get(key) === null) return;
    Storage.removeItemSync(key);
    cache.set(key, null);
  },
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
export const clearDeviceStorage = (): void => {
  cache.clear();
  Storage.clearSync();
};
