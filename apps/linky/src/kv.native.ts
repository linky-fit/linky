import type { KeyValueStorage } from "@linky-fit/linksync/evolu";

const items = new Map<string, string>();

/** In memory until a later stage picks native device-local storage. */
export const kv: KeyValueStorage = {
  getItem: (key) => items.get(key) ?? null,
  setItem: (key, value) => {
    items.set(key, value);
  },
  removeItem: (key) => {
    items.delete(key);
  },
};
