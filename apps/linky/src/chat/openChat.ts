import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import * as RM from "@linky-fit/linky-core/react/messages";
import { Atom } from "effect/reactivity";
import { useIsFocused } from "expo-router";
import * as React from "react";
import { AppState } from "react-native";
export const useAppActive = (): boolean => {
  const [active, setActive] = React.useState(
    AppState.currentState === "active",
  );
  React.useEffect(() => {
    const sub = AppState.addEventListener("change", (s) =>
      setActive(s === "active"),
    );
    return () => sub.remove();
  }, []);
  return active;
};
type OpenChat = { readonly id: string; readonly ids: ReadonlySet<string> };
const openChatAtom = Atom.keepAlive(Atom.make<OpenChat | null>(null));
// Derived atom announces only id changes so scrolling does not re-render id readers.
const openChatIdAtom = Atom.readable((get) => get(openChatAtom)?.id ?? null);
const EMPTY: ReadonlySet<string> = new Set();
export const useOpenChatId = (): string | null => useAtomValue(openChatIdAtom);
export const useObserveOpenChat = (
  chatId: string,
): ((keys: ReadonlyArray<string>) => void) => {
  const focused = useIsFocused();
  const active = useAppActive();
  const setOpen = useAtomSet(openChatAtom);
  const onScreenRef = React.useRef<ReadonlyArray<string>>([]);
  React.useEffect(() => {
    if (focused)
      setOpen({
        id: chatId,
        ids: active ? new Set(onScreenRef.current) : EMPTY,
      });
  }, [active, chatId, focused, setOpen]);
  React.useEffect(
    () =>
      focused ? () => setOpen((c) => (c?.id === chatId ? null : c)) : undefined,
    [chatId, focused, setOpen],
  );
  return React.useCallback(
    (keys) => {
      onScreenRef.current = keys;
      if (!focused || !active) return;
      setOpen((c) =>
        c?.id !== chatId || keys.every((k) => c.ids.has(k))
          ? c
          : { id: chatId, ids: new Set([...c.ids, ...keys]) },
      );
    },
    [active, chatId, focused, setOpen],
  );
};
export const useOpenChatReadSync = (
  params: Omit<
    Parameters<typeof RM.useChatReadCursorSync>[0] &
      Parameters<typeof RM.useObservedSeenReceiptSync>[0],
    "observedIds"
  >,
): void => {
  const observedIds = useAtomValue(openChatAtom)?.ids ?? EMPTY;
  RM.useChatReadCursorSync({ ...params, observedIds });
  RM.useObservedSeenReceiptSync({ ...params, observedIds });
};
