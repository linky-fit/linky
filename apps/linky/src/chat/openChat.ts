import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { useIsFocused } from "expo-router";
import { Atom } from "effect/reactivity";
import { useEffect } from "react";

/** The conversation whose screen is focused; null when none is. */
const openChatIdAtom = Atom.keepAlive(Atom.make<string | null>(null));

export const useOpenChatId = (): string | null => useAtomValue(openChatIdAtom);

/** Marks `chatId` as the conversation on screen while its screen is focused. */
export const usePublishOpenChat = (chatId: string | null): void => {
  const focused = useIsFocused();
  const setOpenChatId = useAtomSet(openChatIdAtom);
  useEffect(() => {
    if (!focused || chatId === null) return;
    setOpenChatId(chatId);
    return () =>
      setOpenChatId((current) => (current === chatId ? null : current));
  }, [chatId, focused, setOpenChatId]);
};
