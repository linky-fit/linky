import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { unreadByContactIdAtom } from "@linky-fit/linky-core/state/contacts/contactsList";
import { kvSeededAtom } from "@linky-fit/linky-core/state/platform";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { saltedDigest } from "@linky-fit/linky-core/utils/saltedDigest";
import { readKvJson, writeKvJson } from "@linky-fit/linky-core/utils/storage";
import { Schema } from "effect";
import { Atom } from "effect/reactivity";
import { useIsFocused } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { useAppActive } from "../shell/useAppActive";

const key = "linky.localReadCursors";
const Cursors = Schema.Record(Schema.String, Schema.Int);

// Groups and unknown senders have no synced read cursor.
const cursorsAtom = kvSeededAtom<Readonly<Record<string, number>>>(
  (kv) => readKvJson(kv, key, Cursors, {}),
  (kv, cursors) => writeKvJson(kv, key, cursors),
);

const cursorKeyAtom = Atom.make((get) => {
  const me = get(currentPubkeyAtom);
  const salt = get(deviceSaltAtom);
  return (id: string) => saltedDigest(JSON.stringify([me, id]), salt);
});

export const localSeenAtom = Atom.make((get) => {
  const cursors = get(cursorsAtom);
  const keyOf = get(cursorKeyAtom);
  return (id: string) => cursors[keyOf(id)] ?? 0;
});

export const unreadDirectAtom = Atom.make((get) => {
  const seen = get(localSeenAtom);
  return new Map(
    [...get(unreadByContactIdAtom)].filter(([id, time]) => time > seen(id)),
  );
});

export function useLocalReadCursor(
  id: string | null,
  latestId: string | undefined,
  sentAt: number | undefined,
) {
  const focused = useIsFocused();
  const active = useAppActive();
  const keyOf = useAtomValue(cursorKeyAtom);
  const setCursors = useAtomSet(cursorsAtom);
  const [onScreen, setOnScreen] = useState<readonly string[]>([]);
  const observe = useCallback(
    (keys: readonly string[]) => {
      if (id !== null) setOnScreen(keys);
    },
    [id],
  );
  const visible = latestId !== undefined && onScreen.includes(latestId);
  const seen = useAtomValue(localSeenAtom);
  useEffect(() => {
    if (!active || !focused || !visible || id === null || !sentAt) return;
    const digest = keyOf(id);
    setCursors((current) =>
      (current[digest] ?? 0) >= sentAt
        ? current
        : { ...current, [digest]: sentAt },
    );
  }, [active, focused, visible, id, keyOf, sentAt, setCursors]);
  return {
    observe,
    visibleKeys: active && focused ? onScreen : [],
    seen: id === null ? 0 : seen(id),
  };
}
