import type { KeyValueStorage } from "@linky-fit/linksync/evolu";

const attempt = <A>(read: () => A, fallback: A): A => {
  try {
    return read();
  } catch {
    return fallback;
  }
};

/** localStorage, the store the Vite app keeps linksync's device-local keys in. */
export const kv: KeyValueStorage = {
  getItem: (key) => attempt(() => localStorage.getItem(key), null),
  setItem: (key, value) =>
    attempt(() => localStorage.setItem(key, value), undefined),
  removeItem: (key) => attempt(() => localStorage.removeItem(key), undefined),
};
