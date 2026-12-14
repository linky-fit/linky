import type {
  OwnSeenReceiptConfirmed,
  SeenReceiptReceived,
} from "@linky-fit/linkstr";
import { FOR_NOW, NO_WRITE, type WriteOutcome } from "./storeWrite";

/** Peer's reported seen window: our messages in (sinceSec, seenUpToSec]. */
export interface PeerSeenWindow {
  sinceSec: number;
  seenUpToSec: number;
}

// A hostile peer could report a far-future cursor that would mark every
// message seen forever; clamp what we accept to shortly after "now".
const PEER_SEEN_FUTURE_MARGIN_SEC = 24 * 60 * 60;

export interface SeenReceiptInboxContext {
  advanceContactPeerSeen: (
    contactId: string,
    window: PeerSeenWindow,
  ) => Promise<WriteOutcome>;
  findContactId: (pubkey: string) => string | null;
  getPeerSeenWindow: (contactId: string) => PeerSeenWindow | null;
  identitySinceSec: number | null;
  isBlockedPubkey: (pubkey: string) => boolean;
  nowSec: number;
  /** True once the receipt is kept across starts. */
  recordSentSeenReceipt: (
    peerPubkey: string,
    seenUpToSec: number,
    sinceSec: number,
  ) => boolean;
}

/**
 * Monotonic by seenUpToSec, so replaying the inbox backfill window is a
 * no-op unless a wider window fills a gap at the same cursor.
 */
export const resolvePeerSeenAdvance = (
  current: PeerSeenWindow | null,
  incoming: PeerSeenWindow,
  nowSec: number,
): PeerSeenWindow | null => {
  const seenUpToSec = Math.min(
    incoming.seenUpToSec,
    nowSec + PEER_SEEN_FUTURE_MARGIN_SEC,
  );
  if (incoming.sinceSec >= seenUpToSec) return null;
  if (
    current &&
    (seenUpToSec < current.seenUpToSec ||
      (seenUpToSec === current.seenUpToSec &&
        incoming.sinceSec >= current.sinceSec))
  )
    return null;
  const sinceSec =
    current && incoming.sinceSec <= current.seenUpToSec
      ? Math.min(current.sinceSec, incoming.sinceSec)
      : incoming.sinceSec;
  return { sinceSec, seenUpToSec };
};

export const applySeenReceiptReceived = (
  event: SeenReceiptReceived,
  ctx: SeenReceiptInboxContext,
): Promise<WriteOutcome> => {
  if (ctx.isBlockedPubkey(event.from)) return FOR_NOW;
  if (ctx.identitySinceSec !== null && event.sentAt < ctx.identitySinceSec) {
    return NO_WRITE;
  }
  // Receipts from unknown-contact threads are dropped: they have no contact
  // row to hold the window, and their chats show no seen state anyway. Saving
  // the contact later gives them one.
  const contactId = ctx.findContactId(event.from);
  if (contactId === null) return FOR_NOW;

  const advance = resolvePeerSeenAdvance(
    ctx.getPeerSeenWindow(contactId),
    { sinceSec: event.sinceSec, seenUpToSec: event.seenUpToSec },
    ctx.nowSec,
  );
  return advance === null
    ? NO_WRITE
    : ctx.advanceContactPeerSeen(contactId, advance);
};

/**
 * Echo of a receipt we sent (this or another device). Seeds the "already
 * reported up to" map so sessions and devices don't resend receipts the peer
 * already has. Where the map lives in memory only, the echo stays for now and
 * the 2-day inbox replay restores it on every startup.
 */
export const applyOwnSeenReceiptConfirmed = (
  event: OwnSeenReceiptConfirmed,
  ctx: SeenReceiptInboxContext,
): Promise<WriteOutcome> =>
  ctx.recordSentSeenReceipt(event.to, event.seenUpToSec, event.sinceSec)
    ? NO_WRITE
    : FOR_NOW;
