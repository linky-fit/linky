import type {
  OwnSeenReceiptConfirmed,
  SeenReceiptReceived,
} from "@linky-fit/linkstr";
import type { OwnSeenReceiptSends } from "./sentSeenReceipts";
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
  recordSentSeenReceipt: (peerPubkey: string, seenUpToSec: number) => boolean;
  /** Receipts this device sends, whose positions their send's own result keeps instead of the echo. */
  ownSends?: OwnSeenReceiptSends | undefined;
}

/**
 * Monotonic by seenUpToSec, so replaying the inbox backfill window is a
 * no-op: only a receipt that moves the cursor forward produces a write.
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
  if (current !== null && seenUpToSec <= current.seenUpToSec) return null;
  return { sinceSec: incoming.sinceSec, seenUpToSec };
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
 * the 2-day inbox replay restores it on every startup. The echo of one of
 * `ownSends` records nothing: its copy to the peer may have been rejected.
 */
export const applyOwnSeenReceiptConfirmed = (
  event: OwnSeenReceiptConfirmed,
  ctx: SeenReceiptInboxContext,
): Promise<WriteOutcome> => {
  const clientId = event.clientId ?? "";
  const ownSend = ctx.ownSends?.get(clientId);
  if (ownSend !== undefined) {
    ctx.ownSends?.delete(clientId);
    return ownSend.then((kept) => (kept ? NO_WRITE : FOR_NOW));
  }
  return ctx.recordSentSeenReceipt(event.to, event.seenUpToSec)
    ? NO_WRITE
    : FOR_NOW;
};
