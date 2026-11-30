import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { useChatReadCursorSync } from "@linky-fit/linky-core/react/messages/useChatReadCursorSync";
import { useChatSeenReceiptSync } from "@linky-fit/linky-core/react/messages/useChatSeenReceiptSync";
import { summarizeConversationReadTimes } from "@linky-fit/linky-core/lib/chatUnread";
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
 * The latest second such that every incoming message at or before it has been
 * on screen or was already read (after `lastSeenAtSec`, or without a cursor
 * after our last word, as `isConversationUnread` counts), up to the newest
 * message. Deleted and outgoing messages hold nothing.
 */
export const readUpToSec = (
  messages: ReadonlyArray<LocalNostrMessage>,
  shownIds: ReadonlySet<string>,
  lastSeenAtSec: number,
): number => {
  const readAtSec =
    lastSeenAtSec > 0
      ? lastSeenAtSec
      : summarizeConversationReadTimes(messages).newestOutgoingAtSec;
  let newestSec = readAtSec;
  let firstUnseenSec = Infinity;
  for (const message of messages) {
    const atSec = atSecOf(message);
    newestSec = Math.max(newestSec, atSec);
    const unseen =
      message.direction === "in" &&
      !message.deletedAtSec &&
      atSec > readAtSec &&
      !shownIds.has(message.id);
    if (unseen) firstUnseenSec = Math.min(firstUnseenSec, atSec);
  }
  return Math.min(newestSec, firstUnseenSec - 1);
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
 * as far as `readUpToSec` counts its screen's rows read: a message never on
 * screen stays unread and unreported, and so does every message after it.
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
    recipientFirst: true,
  });
};
