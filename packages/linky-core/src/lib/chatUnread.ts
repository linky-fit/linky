type ReadMsg = { createdAtSec: number; direction: "in" | "out" };
type Times = {
  newestAnyAtSec: number;
  newestIncomingAtSec: number;
  newestOutgoingAtSec: number;
};
const pos = (v: number | null | undefined) =>
  v && Number.isFinite(v) && v > 0 ? v : 0;
const add = (t: Times, m: ReadMsg) => {
  const s = pos(m.createdAtSec);
  if (!s) return;
  if (s > t.newestAnyAtSec) t.newestAnyAtSec = s;
  if (m.direction === "in") {
    if (s > t.newestIncomingAtSec) t.newestIncomingAtSec = s;
  } else if (s > t.newestOutgoingAtSec) t.newestOutgoingAtSec = s;
};
const zero = (): Times => ({
  newestAnyAtSec: 0,
  newestIncomingAtSec: 0,
  newestOutgoingAtSec: 0,
});
export const summarizeConversationReadTimes = (
  msgs: readonly ReadMsg[],
): Times => {
  const t = zero();
  for (const m of msgs) add(t, m);
  return t;
};
const isUnread = (t: Times, lastSeen: number | null): boolean => {
  if (!t.newestIncomingAtSec) return false;
  const c = pos(lastSeen);
  return c > 0
    ? t.newestIncomingAtSec > c
    : !t.newestOutgoingAtSec || t.newestIncomingAtSec > t.newestOutgoingAtSec;
};
export const resolveChatLastSeenAdvance = (
  t: Times,
  lastSeen: number | null,
): number | null =>
  isUnread(t, lastSeen) && t.newestAnyAtSec > pos(lastSeen)
    ? t.newestAnyAtSec
    : null;
export const collectUnreadNewestIncomingByContactId = (
  msgs: readonly (ReadMsg & { contactId: string })[],
  lastSeen: ReadonlyMap<string, number>,
  visibleSinceSec: number | null,
): Map<string, number> => {
  const byC = new Map<string, Times>();
  for (const m of msgs) {
    const cid = m.contactId.trim();
    if (!cid || m.createdAtSec <= (visibleSinceSec ?? 0)) continue;
    let t = byC.get(cid);
    if (!t) byC.set(cid, (t = zero()));
    add(t, m);
  }
  const out = new Map<string, number>();
  for (const [cid, t] of byC)
    if (isUnread(t, lastSeen.get(cid) ?? null))
      out.set(cid, t.newestIncomingAtSec);
  return out;
};
export const contactsToRestore = <
  C extends { id: string; archivedAtSec: number | null },
>(
  contacts: readonly C[],
  unread: ReadonlyMap<string, number>,
): C[] =>
  contacts.filter((c) => {
    const arch = pos(c.archivedAtSec);
    return arch > 0 && (unread.get(c.id.trim()) ?? 0) > arch;
  });
