import { useCallback, useSyncExternalStore } from "react";

/** A set of message ids that notifies per id, so only the components reading a changed id re-render. */
export interface MessageIdSet {
  readonly has: (id: string) => boolean;
  readonly subscribe: (id: string, listener: () => void) => () => void;
}

export interface GrowingMessageIdSet extends MessageIdSet {
  /** Adds `ids` to the set. */
  readonly add: (ids: Iterable<string>) => void;
}

export const createMessageIdSet = (): GrowingMessageIdSet => {
  const ids = new Set<string>();
  const listeners = new Map<string, Set<() => void>>();
  const notify = (changed: Iterable<string>) => {
    for (const id of changed)
      listeners.get(id)?.forEach((listener) => listener());
  };
  return {
    has: (id) => ids.has(id),
    subscribe: (id, listener) => {
      const forId = listeners.get(id) ?? new Set();
      listeners.set(id, forId.add(listener));
      return () => {
        forId.delete(listener);
        if (forId.size === 0) listeners.delete(id);
      };
    },
    add: (added) => {
      const fresh = [...added].filter((id) => !ids.has(id));
      if (fresh.length === 0) return;
      fresh.forEach((id) => ids.add(id));
      notify(fresh);
    },
  };
};

/** Whether `id` is in `set`, re-rendering only when that changes. */
export const useMessageIdIn = (set: MessageIdSet, id: string): boolean => {
  const subscribe = useCallback(
    (listener: () => void) => set.subscribe(id, listener),
    [id, set],
  );
  const read = useCallback(() => set.has(id), [id, set]);
  return useSyncExternalStore(subscribe, read, read);
};

/** One value outside React state, so only the components reading it re-render when it changes. */
export interface ValueStore<T> {
  readonly get: () => T;
  readonly set: (value: T) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

export const createValueStore = <T>(initial: T): ValueStore<T> => {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      if (Object.is(next, value)) return;
      value = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

export const useStoreValue = <T>(store: ValueStore<T>): T =>
  useSyncExternalStore(store.subscribe, store.get, store.get);
