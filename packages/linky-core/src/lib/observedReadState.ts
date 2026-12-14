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

/** The most windows kept per peer; gaps can split a visit into several windows. */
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

export const isCovered = (windows: ReadonlyArray<SeenWindow>, atSec: number) =>
  windows.some(
    ({ sinceSec, seenUpToSec }) => atSec > sinceSec && atSec <= seenUpToSec,
  );

const isLiveIncoming = (message: ObservedMessage) =>
  message.direction === "in" && !message.deletedAtSec;

/** Report the newest observed run without covering a gap or splitting a second. */
export const observedSeenWindow = (
  messages: ReadonlyArray<ObservedMessage>,
  observedIds: ReadonlySet<string>,
  enabledAtSec: number,
  confirmed: ReadonlyArray<SeenWindow>,
): SeenWindow | null => {
  const floor = Math.max(enabledAtSec, ...confirmed.map((w) => w.seenUpToSec));
  const unseen = new Set<number>();
  for (const message of messages) {
    const at = atSecOf(message);
    if (
      isLiveIncoming(message) &&
      at > enabledAtSec &&
      !observedIds.has(message.id) &&
      !isCovered(confirmed, at)
    )
      unseen.add(at);
  }
  let newest = enabledAtSec;
  for (const message of messages) {
    const at = atSecOf(message);
    if (
      isLiveIncoming(message) &&
      at > newest &&
      !unseen.has(at) &&
      !isCovered(confirmed, at)
    )
      newest = at;
  }
  if (newest === enabledAtSec) return null;
  const seenUpToSec = Math.max(newest, floor);
  let sinceSec = enabledAtSec;
  for (const at of unseen)
    if (at <= seenUpToSec) sinceSec = Math.max(sinceSec, at);
  if (newest <= sinceSec) return null;
  return { sinceSec, seenUpToSec };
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
  let holdSec = Infinity;
  for (const message of messages) {
    const at = atSecOf(message);
    if (
      isLiveIncoming(message) &&
      at > readAtSec &&
      !observedIds.has(message.id)
    )
      holdSec = Math.min(holdSec, at);
  }
  return resolveChatLastSeenAdvance(
    summarizeConversationReadTimes(
      messages.filter((message) => atSecOf(message) < holdSec),
    ),
    lastSeenAtSec > 0 ? lastSeenAtSec : null,
  );
};
