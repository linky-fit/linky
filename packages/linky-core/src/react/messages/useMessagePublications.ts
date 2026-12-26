import { RegistryContext, useAtomSet } from "@linky-fit/linkstr-react";
import { Atom } from "effect/reactivity";
import { useCallback, useContext, useEffect, useRef } from "react";
import {
  mergePublications,
  MessagePublications,
  MessageSources,
} from "../../lib/messagePublications";
import { kvSeededAtom } from "../../state/platform";
import { readKvJson, writeKvJson } from "../../utils/storage";

const key = "linky.messagePublications";
export const messagePublicationsAtom = kvSeededAtom<MessagePublications>(
  (kv) => readKvJson(kv, key, MessagePublications, {}),
  (kv, data) => writeKvJson(kv, key, data),
);

export function useRecordPublications() {
  const set = useAtomSet(messagePublicationsAtom);
  return useCallback(
    (copies: MessagePublications) => {
      if (Object.keys(copies).length)
        set((current) => mergePublications(current, copies));
    },
    [set],
  );
}

const sourcesKey = "linky.messageSources";
const SOURCES_FLUSH_DELAY_MS = 1_000;
const storedSourcesAtom = kvSeededAtom<MessageSources>(
  (kv) => readKvJson(kv, sourcesKey, MessageSources, {}),
  (kv, data) => writeKvJson(kv, sourcesKey, data),
);
const pendingSourcesAtom = Atom.keepAlive(
  Atom.make<readonly MessageSources[]>([]),
);
export const messageSourcesAtom = Atom.make(
  (get): MessageSources =>
    Object.assign({}, get(storedSourcesAtom), ...get(pendingSourcesAtom)),
);

/** Stores a burst of sources in one write, at the latest when the app hides. */
export function useRecordSources(
  subscribeAppHidden: (listener: () => void) => () => void,
) {
  const registry = useContext(RegistryContext);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (timer.current === null) return;
    clearTimeout(timer.current);
    timer.current = null;
    const pending: MessageSources = Object.assign(
      {},
      ...registry.get(pendingSourcesAtom),
    );
    registry.update(storedSourcesAtom, (stored) =>
      mergePublications(stored, pending),
    );
    registry.set(pendingSourcesAtom, []);
  }, [registry]);
  useEffect(() => {
    const unsubscribe = subscribeAppHidden(flush);
    return () => {
      unsubscribe();
      flush();
    };
  }, [flush, subscribeAppHidden]);
  return useCallback(
    (sources: MessageSources) => {
      if (!Object.keys(sources).length) return;
      registry.update(pendingSourcesAtom, (pending) => [...pending, sources]);
      timer.current ??= setTimeout(flush, SOURCES_FLUSH_DELAY_MS);
    },
    [flush, registry],
  );
}
