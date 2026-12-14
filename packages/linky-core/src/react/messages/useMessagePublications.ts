import { useAtomSet } from "@linky-fit/linkstr-react";
import { useCallback } from "react";
import {
  mergePublications,
  MessagePublications,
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
