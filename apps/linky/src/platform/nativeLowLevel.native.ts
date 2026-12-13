import {
  getInspectorEmissionEnabled,
  reportAppLog,
} from "@linky-fit/linky-core/inspector";
import type { KeyValuePort, SyncStorage } from "@linky-fit/linky-core/platform";
import * as SecureStore from "expo-secure-store";
import { Storage } from "expo-sqlite/kv-store";
import type { SecureStoreApi } from "./platformShared";
const cache = new Map<string, string | null>();
let s = { r: 0, rMs: 0, w: 0, wMs: 0 };
let timer: ReturnType<typeof setTimeout> | null = null;
const track = <T>(w: boolean, run: () => T): T => {
  if (!getInspectorEmissionEnabled()) return run();
  const t0 = performance.now();
  const res = run();
  const ms = performance.now() - t0;
  if (w) {
    s.w += 1;
    s.wMs += ms;
  } else {
    s.r += 1;
    s.rMs += ms;
  }
  timer ??= setTimeout(() => {
    timer = null;
    const { r: reads, w: writes, rMs, wMs } = s;
    s = { r: 0, rMs: 0, w: 0, wMs: 0 };
    const readMs = Math.round(rMs * 10) / 10;
    const writeMs = Math.round(wMs * 10) / 10;
    if (readMs + writeMs >= 40 || reads + writes >= 25)
      reportAppLog({
        tag: "perf.kvSlow",
        summary: `Native KV: ${reads}r (${readMs}ms), ${writes}w (${writeMs}ms)`,
        payload: { reads, readMs, writes, writeMs },
      });
  }, 500);
  return res;
};
export const deviceStorage: SyncStorage = {
  getItem: (k) => {
    const c = cache.get(k);
    if (c !== undefined) return c;
    const v = track(false, () => Storage.getItemSync(k));
    cache.set(k, v);
    return v;
  },
  setItem: (k, v) => {
    if (cache.get(k) === v) return;
    track(true, () => Storage.setItemSync(k, v));
    cache.set(k, v);
  },
  removeItem: (k) => {
    if (cache.get(k) === null) return;
    track(true, () => Storage.removeItemSync(k));
    cache.set(k, null);
  },
  keys: () => Storage.getAllKeysSync(),
};
const tryOr = <A>(fn: () => A, fb: A): A => {
  try {
    return fn();
  } catch {
    return fb;
  }
};
export const deviceKv: KeyValuePort = {
  getItem: (k) => tryOr(() => deviceStorage.getItem(k), null),
  setItem: (k, v) => tryOr(() => deviceStorage.setItem(k, v), undefined),
  removeItem: (k) => tryOr(() => deviceStorage.removeItem(k), undefined),
  keys: () => tryOr(() => deviceStorage.keys(), []),
  trySetItem: (k, v) => tryOr(() => (deviceStorage.setItem(k, v), true), false),
};
export const clearDeviceStorage = (): void => {
  cache.clear();
  Storage.clearSync();
};
// Readable in the background after the first unlock, and never restored onto another device.
const options: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};
export const deviceSecureStore: SecureStoreApi = {
  getItemAsync: (key) => SecureStore.getItemAsync(key, options),
  setItemAsync: (key, value) => SecureStore.setItemAsync(key, value, options),
  deleteItemAsync: (key) => SecureStore.deleteItemAsync(key, options),
};
