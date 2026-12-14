import { useAtomSet } from "@linky-fit/linkstr-react";
import { useCallback } from "react";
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
export const messageSourcesAtom = kvSeededAtom<MessageSources>(
  (kv) => readKvJson(kv, sourcesKey, MessageSources, {}),
  (kv, data) => writeKvJson(kv, sourcesKey, data),
);

export function useRecordSources() {
  const set = useAtomSet(messageSourcesAtom);
  return useCallback(
    (sources: MessageSources) => {
      if (Object.keys(sources).length)
        set((current) => mergePublications(current, sources));
    },
    [set],
  );
}
