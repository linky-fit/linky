import * as CU from "./chatUnread";
export interface ObservedMessage {
  readonly id: string;
  readonly createdAtSec: number;
  readonly direction: "in" | "out";
  readonly deletedAtSec?: number | null | undefined;
}
export interface SeenWindow {
  readonly sinceSec: number;
  readonly seenUpToSec: number;
}
const liveIn = (m: ObservedMessage) => m.direction === "in" && !m.deletedAtSec;
export const mergeSeenWindow = (
  ws: ReadonlyArray<SeenWindow>,
  win: SeenWindow,
): ReadonlyArray<SeenWindow> => {
  const out: SeenWindow[] = [];
  for (const w of [...ws, win].sort((a, b) => a.sinceSec - b.sinceSec)) {
    const prev = out.at(-1);
    if (prev && w.sinceSec <= prev.seenUpToSec)
      out[out.length - 1] = {
        sinceSec: prev.sinceSec,
        seenUpToSec: Math.max(prev.seenUpToSec, w.seenUpToSec),
      };
    else out.push(w);
  }
  return out.slice(-8);
};
const firstUnobs = (
  msgs: ReadonlyArray<ObservedMessage>,
  obs: ReadonlySet<string>,
  after: number,
  skip: (s: number) => boolean = () => false,
) => {
  let first = Infinity;
  for (const m of msgs) {
    const s = m.createdAtSec || 0;
    if (liveIn(m) && s > after && !obs.has(m.id) && !skip(s))
      first = Math.min(first, s);
  }
  return first;
};
export const seenReceiptUpTo = (
  msgs: ReadonlyArray<ObservedMessage>,
  obs: ReadonlySet<string>,
  since: number,
  confirmed: ReadonlyArray<SeenWindow>,
): number | null => {
  const hold = firstUnobs(msgs, obs, since, (s) =>
    confirmed.some((w) => s > w.sinceSec && s <= w.seenUpToSec),
  );
  const floor = Math.max(since, ...confirmed.map((w) => w.seenUpToSec));
  let upTo: number | null = null;
  for (const m of msgs) {
    const s = m.createdAtSec || 0;
    if (liveIn(m) && s > floor && s < hold) upTo = Math.max(upTo ?? 0, s);
  }
  return upTo;
};
export const readCursorUpTo = (
  msgs: ReadonlyArray<ObservedMessage>,
  obs: ReadonlySet<string>,
  lastSeen: number,
): number | null => {
  const at =
    lastSeen > 0
      ? lastSeen
      : CU.summarizeConversationReadTimes(msgs).newestOutgoingAtSec;
  const hold = firstUnobs(msgs, obs, at);
  return CU.resolveChatLastSeenAdvance(
    CU.summarizeConversationReadTimes(
      msgs.filter((m) => (m.createdAtSec || 0) < hold),
    ),
    lastSeen > 0 ? lastSeen : null,
  );
};
