import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { useChatReadCursorSync } from "@linky-fit/linky-core/react/messages/useChatReadCursorSync";
import { useChatSeenReceiptSync } from "@linky-fit/linky-core/react/messages/useChatSeenReceiptSync";
import { useIsFocused } from "expo-router";
import { Atom } from "effect/reactivity";
import { useEffect, useMemo } from "react";

interface OpenChat {
  readonly id: string;
  /** The newest message time among the rows its screen has shown while focused. */
  readonly shownUpToSec: number;
}

/** The conversation whose screen is focused; null when none is. */
const openChatAtom = Atom.keepAlive(Atom.make<OpenChat | null>(null));

export const useOpenChatId = (): string | null =>
  useAtomValue(openChatAtom)?.id ?? null;

/** Marks `chatId` as the conversation on screen while its screen is focused, with the newest message time it has shown. */
export const usePublishOpenChat = (
  chatId: string | null,
  shownUpToSec: number,
): void => {
  const focused = useIsFocused();
  const setOpenChat = useAtomSet(openChatAtom);
  useEffect(() => {
    if (!focused || chatId === null) return;
    setOpenChat({ id: chatId, shownUpToSec });
  }, [chatId, focused, setOpenChat, shownUpToSec]);
  useEffect(() => {
    if (!focused || chatId === null) return;
    return () =>
      setOpenChat((current) => (current?.id === chatId ? null : current));
  }, [chatId, focused, setOpenChat]);
};

type ReadCursorParams = Parameters<typeof useChatReadCursorSync>[0];
type SeenReceiptParams = Parameters<typeof useChatSeenReceiptSync>[0];

/**
 * Advances the focused conversation's read cursor and reports it to the peer,
 * as far as the newest message its screen has shown: seeing a row reads what
 * came before it, and a row never on screen stays unread and unreported.
 */
export const useOpenChatReadSync = ({
  chatMessages,
  ...params
}: ReadCursorParams & SeenReceiptParams): void => {
  const shownUpToSec = useAtomValue(openChatAtom)?.shownUpToSec ?? 0;
  const shown = useMemo(
    () =>
      chatMessages.filter(
        (message) => (message.createdAtSec || 0) <= shownUpToSec,
      ),
    [chatMessages, shownUpToSec],
  );
  useChatReadCursorSync({ ...params, chatMessages: shown });
  useChatSeenReceiptSync({
    ...params,
    chatMessages: shown,
    recheckAfterSend: true,
  });
};
