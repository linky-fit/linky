import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";

const memoryKeyValue = (): KeyValuePort => {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    keys: () => [...items.keys()],
    trySetItem: (key, value) => {
      items.set(key, value);
      return true;
    },
  };
};

/**
 * Where the inbox records the gift wraps it handled. A temporary session
 * keeps its messages in memory only, so its records stay there too: a durable
 * record would make the next session skip the wrap whose message is gone.
 */
export const handledWrapStorage = (
  kv: KeyValuePort,
  memoryOnly: boolean,
): KeyValuePort => (memoryOnly ? memoryKeyValue() : kv);
