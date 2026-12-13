import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { useChatReadCursorSync } from "@linky-fit/linky-core/react/messages/useChatReadCursorSync";
import { useObservedSeenReceiptSync } from "@linky-fit/linky-core/react/messages/useObservedSeenReceiptSync";
import { Atom } from "effect/reactivity";
import { useIsFocused } from "expo-router";
import { useCallback, useEffect, useRef } from "react";
import { useAppActive } from "../shell/useAppActive";

interface OpenChat {
  readonly id: string;
  readonly observedIds: ReadonlySet<string>;
}

const openChatAtom = Atom.keepAlive(Atom.make<OpenChat | null>(null));
// Derived atom announces only id changes so scrolling does not re-render id readers.
const openChatIdAtom = Atom.readable(
  (get): string | null => get(openChatAtom)?.id ?? null,
);
const EMPTY: ReadonlySet<string> = new Set();

export const useOpenChatId = (): string | null => useAtomValue(openChatIdAtom);

export const useObserveOpenChat = (
  chatId: string,
): ((keys: ReadonlyArray<string>) => void) => {
  const focused = useIsFocused();
  const active = useAppActive();
  const setOpenChat = useAtomSet(openChatAtom);
  const onScreen = useRef<ReadonlyArray<string>>([]);
  useEffect(() => {
    if (focused)
      setOpenChat({
        id: chatId,
        observedIds: active ? new Set(onScreen.current) : EMPTY,
      });
  }, [active, chatId, focused, setOpenChat]);
  useEffect(() => {
    if (!focused) return;
    return () => setOpenChat((cur) => (cur?.id === chatId ? null : cur));
  }, [chatId, focused, setOpenChat]);
  return useCallback(
    (keys) => {
      onScreen.current = keys;
      if (!focused || !active) return;
      setOpenChat((cur) =>
        cur?.id !== chatId || keys.every((k) => cur.observedIds.has(k))
          ? cur
          : { id: chatId, observedIds: new Set([...cur.observedIds, ...keys]) },
      );
    },
    [active, chatId, focused, setOpenChat],
  );
};

export const useOpenChatReadSync = (
  params: Omit<
    Parameters<typeof useChatReadCursorSync>[0] &
      Parameters<typeof useObservedSeenReceiptSync>[0],
    "observedIds"
  >,
): void => {
  const observedIds = useAtomValue(openChatAtom)?.observedIds ?? EMPTY;
  useChatReadCursorSync({ ...params, observedIds });
  useObservedSeenReceiptSync({ ...params, observedIds });
};
