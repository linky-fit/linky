import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { getInspectorEmissionEnabled } from "@linky-fit/linky-core/inspector/inspector";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import type { SyncStorage } from "@linky-fit/linky-core/platform/storageKeyValueStore";
import { Storage } from "expo-sqlite/kv-store";

// Read-through cache for the synchronous SQLite KV store so repeated reads and
// unchanged writes stay in memory instead of crossing the JSI/SQLite bridge.
const cache = new Map<string, string | null>();

const KV_WINDOW_MS = 500;
const KV_SLOW_MS = 40;
const KV_SLOW_OPS = 25;
const KV_SAMPLE_LIMIT = 8;

let kvReads = 0;
let kvReadMs = 0;
let kvWrites = 0;
let kvWriteMs = 0;
let kvSampleKeys: string[] = [];
let kvTimer: ReturnType<typeof setTimeout> | null = null;

const flushKvStats = () => {
  kvTimer = null;
  const reads = kvReads;
  const readMs = Math.round(kvReadMs * 10) / 10;
  const writes = kvWrites;
  const writeMs = Math.round(kvWriteMs * 10) / 10;
  const sampleKeys = kvSampleKeys;
  kvReads = 0;
  kvReadMs = 0;
  kvWrites = 0;
  kvWriteMs = 0;
  kvSampleKeys = [];
  if (readMs + writeMs >= KV_SLOW_MS || reads + writes >= KV_SLOW_OPS) {
    reportAppLog({
      tag: "perf.kvSlow",
      summary: `Native KV: ${reads} reads (${readMs} ms), ${writes} writes (${writeMs} ms)`,
      payload: { reads, readMs, writes, writeMs, sampleKeys },
    });
  }
};

const recordKvOp = (op: "r" | "w", key: string, ms: number) => {
  if (op === "r") {
    kvReads += 1;
    kvReadMs += ms;
  } else {
    kvWrites += 1;
    kvWriteMs += ms;
  }
  if (kvSampleKeys.length < KV_SAMPLE_LIMIT) {
    kvSampleKeys.push(`${op}:${key}`);
  }
  if (kvTimer === null) {
    kvTimer = setTimeout(flushKvStats, KV_WINDOW_MS);
  }
};

/** The app's device-local key-value table, the native counterpart of localStorage; a refused write throws. */
export const deviceStorage: SyncStorage = {
  getItem: (key) => {
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    const track = getInspectorEmissionEnabled();
    const startMs = track ? performance.now() : 0;
    const value = Storage.getItemSync(key);
    if (track) recordKvOp("r", key, performance.now() - startMs);
    cache.set(key, value);
    return value;
  },
  setItem: (key, value) => {
    if (cache.get(key) === value) return;
    const track = getInspectorEmissionEnabled();
    const startMs = track ? performance.now() : 0;
    Storage.setItemSync(key, value);
    if (track) recordKvOp("w", key, performance.now() - startMs);
    cache.set(key, value);
  },
  removeItem: (key) => {
    if (cache.has(key) && cache.get(key) === null) return;
    const track = getInspectorEmissionEnabled();
    const startMs = track ? performance.now() : 0;
    Storage.removeItemSync(key);
    if (track) recordKvOp("w", key, performance.now() - startMs);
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
