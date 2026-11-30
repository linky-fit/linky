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

/** A seen receipt's window: the peer's messages in (sinceSec, seenUpToSec]. */
export interface SeenWindow {
  readonly sinceSec: number;
  readonly seenUpToSec: number;
}

/** The most windows kept per peer; each device and receipts toggle adds at most one. */
const MAX_SEEN_WINDOWS = 8;

/** `windows` with `window` added, overlapping ones merged, the newest few kept. */
export const mergeSeenWindow = (
  windows: ReadonlyArray<SeenWindow>,
  window: SeenWindow,
): ReadonlyArray<SeenWindow> => {
  const merged: SeenWindow[] = [];
  for (const next of [...windows, window].sort(
    (a, b) => a.sinceSec - b.sinceSec,
  )) {
    const last = merged.at(-1);
    if (last !== undefined && next.sinceSec <= last.seenUpToSec)
      merged[merged.length - 1] = {
        sinceSec: last.sinceSec,
        seenUpToSec: Math.max(last.seenUpToSec, next.seenUpToSec),
      };
    else merged.push(next);
  }
  return merged.slice(-MAX_SEEN_WINDOWS);
};

const isCovered = (windows: ReadonlyArray<SeenWindow>, atSec: number) =>
  windows.some(
    ({ sinceSec, seenUpToSec }) => atSec > sinceSec && atSec <= seenUpToSec,
  );

const isLiveIncoming = (message: ObservedMessage) =>
  message.direction === "in" && !message.deletedAtSec;

/** The second of the oldest live incoming message after `afterSec` that is not observed and that `isReported` leaves out. */
const firstUnobservedSec = (
  messages: ReadonlyArray<ObservedMessage>,
  observedIds: ReadonlySet<string>,
  afterSec: number,
  isReported: (atSec: number) => boolean = () => false,
): number => {
  let firstSec = Infinity;
  for (const message of messages) {
    const atSec = atSecOf(message);
    if (
      isLiveIncoming(message) &&
      atSec > afterSec &&
      !observedIds.has(message.id) &&
      !isReported(atSec)
    )
      firstSec = Math.min(firstSec, atSec);
  }
  return firstSec;
};

/**
 * The position to tell the peer in a receipt since `sinceSec`: the newest
 * observed incoming message past every confirmed window such that every
 * live incoming message after `sinceSec` up to its second is observed or
 * inside a confirmed window; null when there is none. Only `observedIds` and
 * the windows count as seen.
 */
export const seenReceiptUpTo = (
  messages: ReadonlyArray<ObservedMessage>,
  observedIds: ReadonlySet<string>,
  sinceSec: number,
  confirmed: ReadonlyArray<SeenWindow>,
): number | null => {
  const holdSec = firstUnobservedSec(messages, observedIds, sinceSec, (atSec) =>
    isCovered(confirmed, atSec),
  );
  const floorSec = Math.max(
    sinceSec,
    ...confirmed.map(({ seenUpToSec }) => seenUpToSec),
  );
  let upToSec: number | null = null;
  for (const message of messages) {
    const atSec = atSecOf(message);
    if (isLiveIncoming(message) && atSec > floorSec && atSec < holdSec)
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
