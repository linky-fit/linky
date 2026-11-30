import {
  resolveChatLastSeenAdvance,
  summarizeConversationReadTimes,
} from "./chatUnread";

/** A conversation's message, as far as read state needs it. */
export interface ObservedMessage {
  readonly id: string;
  readonly createdAtSec: number;
  readonly direction: "in" | "out";
  readonly deletedAtSec?: number | null | undefined;
}

const atSecOf = (message: ObservedMessage) => message.createdAtSec || 0;

/** The second of the oldest incoming message after `afterSec` that is neither deleted nor in `observedIds`. */
const firstUnobservedSec = (
  messages: ReadonlyArray<ObservedMessage>,
  observedIds: ReadonlySet<string>,
  afterSec: number,
): number => {
  let firstSec = Infinity;
  for (const message of messages) {
    const atSec = atSecOf(message);
    if (
      message.direction === "in" &&
      !message.deletedAtSec &&
      atSec > afterSec &&
      !observedIds.has(message.id)
    )
      firstSec = Math.min(firstSec, atSec);
  }
  return firstSec;
};

/**
 * The position to tell the peer: the newest observed incoming message after
 * `reportedUpToSec` such that every incoming, non-deleted message at or before
 * its second is observed or at or before `reportedUpToSec`; null when there is
 * none. Only `observedIds` counts as seen.
 */
export const seenReceiptUpTo = (
  messages: ReadonlyArray<ObservedMessage>,
  observedIds: ReadonlySet<string>,
  reportedUpToSec: number,
): number | null => {
  const holdSec = firstUnobservedSec(messages, observedIds, reportedUpToSec);
  let upToSec: number | null = null;
  for (const message of messages) {
    const atSec = atSecOf(message);
    if (
      message.direction === "in" &&
      !message.deletedAtSec &&
      atSec > reportedUpToSec &&
      atSec < holdSec
    )
      upToSec = Math.max(upToSec ?? 0, atSec);
  }
  return upToSec;
};

/**
 * Where to move the read cursor, or null to leave it: as the Vite app does on
 * opening a chat (`resolveChatLastSeenAdvance`), but over only the messages
 * before the oldest incoming one after the cursor that is not observed. As in
 * `isConversationUnread`, without a cursor the messages up to our last word
 * count as read.
 */
export const readCursorUpTo = (
  messages: ReadonlyArray<ObservedMessage>,
  observedIds: ReadonlySet<string>,
  lastSeenAtSec: number,
): number | null => {
  const readAtSec =
    lastSeenAtSec > 0
      ? lastSeenAtSec
      : summarizeConversationReadTimes(messages).newestOutgoingAtSec;
  const holdSec = firstUnobservedSec(messages, observedIds, readAtSec);
  return resolveChatLastSeenAdvance(
    summarizeConversationReadTimes(
      messages.filter((message) => atSecOf(message) < holdSec),
    ),
    lastSeenAtSec > 0 ? lastSeenAtSec : null,
  );
};
