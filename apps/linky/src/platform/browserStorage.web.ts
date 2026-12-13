import { Schema } from "effect";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { readKvJson, writeKvJson } from "@linky-fit/linky-core/utils/storage";
import { sleep } from "@linky-fit/linky-core/utils/time";

const attempt = <A>(run: () => A, fb: A): A => {
  try {
    return run();
  } catch {
    return fb;
  }
};

export const safeLocalStorageGet = (k: string) =>
  attempt(() => localStorage.getItem(k), null);
export const safeLocalStorageSet = (k: string, v: string) =>
  attempt(() => localStorage.setItem(k, v), undefined);
export const tryLocalStorageSet = (k: string, v: string) =>
  attempt(() => (localStorage.setItem(k, v), true), false);
export const tryLocalStorageRemove = (k: string) =>
  attempt(() => (localStorage.removeItem(k), true), false);
export const safeLocalStorageRemove = (k: string) =>
  attempt(() => localStorage.removeItem(k), undefined);
export const safeLocalStorageClear = () =>
  attempt(() => localStorage.clear(), undefined);
export const safeSessionStorageGet = (k: string) =>
  attempt(() => sessionStorage.getItem(k), null);
export const safeSessionStorageSet = (k: string, v: string) =>
  attempt(() => sessionStorage.setItem(k, v), undefined);
export const safeSessionStorageRemove = (k: string) =>
  attempt(() => sessionStorage.removeItem(k), undefined);
export const safeSessionStorageClear = () =>
  attempt(() => sessionStorage.clear(), undefined);
export const safeLocalStorageKeys = () =>
  attempt(
    () =>
      Array.from({ length: localStorage.length }, (_, i) =>
        localStorage.key(i),
      ).filter((k): k is string => k !== null),
    [],
  );
export const safeLocalStorageGetJson = <A, I>(
  k: string,
  schema: Schema.Codec<A, I>,
  fb: A,
) => readKvJson(localStorageKv, k, schema, fb);
export const safeLocalStorageSetJson = (k: string, v: unknown) =>
  writeKvJson(localStorageKv, k, v);
export const canUseIndexedDb = () =>
  attempt(() => typeof indexedDB !== "undefined", false);

export const inIdbStore = async <A>(
  dbName: string,
  storeName: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => () => A,
  opts?: { keyPath?: string; durability?: IDBTransactionDurability },
): Promise<A> => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(storeName))
        req.result.createObjectStore(
          storeName,
          opts?.keyPath ? { keyPath: opts.keyPath } : undefined,
        );
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () =>
      reject(req.error ?? new Error(`Failed to open ${dbName}`));
  });
  try {
    const tx = db.transaction(
      storeName,
      mode,
      opts?.durability ? { durability: opts.durability } : undefined,
    );
    const read = run(tx.objectStore(storeName));
    await new Promise<void>((res, rej) => {
      tx.oncomplete = () => res();
      tx.onabort = () => rej(tx.error ?? new Error("IDB aborted"));
      tx.onerror = () => rej(tx.error ?? new Error("IDB failed"));
    });
    return read();
  } finally {
    db.close();
  }
};

const LeaseSchema = Schema.NullOr(
  Schema.Struct({ expiresAtMs: Schema.Number, owner: Schema.String }),
);
const readLease = (k: string) => safeLocalStorageGetJson(k, LeaseSchema, null);

export const withLocalStorageLeaseLock = async <T>({
  key,
  ttlMs = 15_000,
  timeoutMs = 15_000,
  waitMs = 50,
  fn,
}: {
  key: string;
  ttlMs?: number;
  timeoutMs?: number;
  waitMs?: number;
  fn: () => Promise<T>;
}): Promise<T> => {
  const ttl = ttlMs > 0 ? Math.floor(ttlMs) : 15_000;
  const timeout = timeoutMs >= 0 ? Math.floor(timeoutMs) : 15_000;
  const wait = waitMs > 0 ? Math.floor(waitMs) : 50;
  const owner =
    globalThis.crypto?.randomUUID?.().trim() ||
    `${Date.now()}:${Math.random().toString(36).slice(2)}`;
  const t0 = Date.now();
  for (;;) {
    const now = Date.now();
    const cur = readLease(key);
    if (!cur || cur.expiresAtMs <= now || cur.owner === owner) {
      safeLocalStorageSetJson(key, { owner, expiresAtMs: now + ttl });
      if (readLease(key)?.owner === owner) break;
    }
    if (now - t0 >= timeout)
      throw new Error(`Timed out waiting for lock: ${key}`);
    await sleep(wait);
  }
  const hb = globalThis.setInterval(
    () => {
      if (readLease(key)?.owner === owner)
        safeLocalStorageSetJson(key, { owner, expiresAtMs: Date.now() + ttl });
    },
    Math.max(250, Math.floor(ttl / 3)),
  );
  try {
    return await fn();
  } finally {
    globalThis.clearInterval(hb);
    if (readLease(key)?.owner === owner) safeLocalStorageRemove(key);
  }
};

export const canLockAcrossTabs = () =>
  typeof navigator.locks?.query === "function";
export const withTabLock = <T>(k: string, fn: () => Promise<T>) =>
  canLockAcrossTabs() ? navigator.locks.request(k, fn) : fn();
export const withTabLockIfFree = <T>(args: {
  key: string;
  ttlMs: number;
  fn: () => Promise<T>;
}): Promise<T | undefined> =>
  canLockAcrossTabs()
    ? navigator.locks.request(args.key, { ifAvailable: true }, (l) =>
        l === null ? undefined : args.fn(),
      )
    : withLocalStorageLeaseLock({ ...args, timeoutMs: 0 });
export const onStorageKeyChangedInAnotherTab = (k: string, cb: () => void) => {
  const fn = (e: StorageEvent) => e.key === k && cb();
  window.addEventListener("storage", fn);
  return () => window.removeEventListener("storage", fn);
};

export const localStorageKv: KeyValuePort = {
  getItem: safeLocalStorageGet,
  setItem: safeLocalStorageSet,
  removeItem: safeLocalStorageRemove,
  keys: safeLocalStorageKeys,
  trySetItem: tryLocalStorageSet,
  onChangedElsewhere: onStorageKeyChangedInAnotherTab,
};
