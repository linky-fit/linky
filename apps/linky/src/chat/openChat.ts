import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { useChatReadCursorSync } from "@linky-fit/linky-core/react/messages/useChatReadCursorSync";
import { useChatSeenReceiptSync } from "@linky-fit/linky-core/react/messages/useChatSeenReceiptSync";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { useIsFocused } from "expo-router";
import { Atom } from "effect/reactivity";
import { useEffect, useMemo } from "react";

interface OpenChat {
  readonly id: string;
  /** How far the rows its screen has shown while focused read it, as `readUpToSec` counts. */
  readonly shownUpToSec: number;
}

/** The conversation whose screen is focused; null when none is. */
const openChatAtom = Atom.keepAlive(Atom.make<OpenChat | null>(null));

export const useOpenChatId = (): string | null =>
  useAtomValue(openChatAtom)?.id ?? null;

const atSecOf = (message: LocalNostrMessage) => message.createdAtSec || 0;

/**
 * How far a conversation is read once the messages `shownIds` have been on
 * screen: up to the newest of them, but short of its second while another
 * message of that second has not been, since read state counts whole seconds.
 */
export const readUpToSec = (
  messages: ReadonlyArray<LocalNostrMessage>,
  shownIds: ReadonlySet<string>,
): number => {
  const newest = Math.max(
    0,
    ...messages.filter(({ id }) => shownIds.has(id)).map(atSecOf),
  );
  const secondUnseen = messages.some(
    (message) => atSecOf(message) === newest && !shownIds.has(message.id),
  );
  return newest > 0 && secondUnseen ? newest - 1 : newest;
};

/** Marks `chatId` as the conversation on screen while its screen is focused, with how far the rows it has shown read it. */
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
