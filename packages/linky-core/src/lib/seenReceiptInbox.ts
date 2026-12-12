import type * as LSTR from "@linky-fit/linkstr";
import { FOR_NOW, NO_WRITE, type WriteOutcome } from "./storeWrite";
export interface PeerSeenWindow {
  sinceSec: number;
  seenUpToSec: number;
}
export interface SeenReceiptInboxContext {
  advanceContactPeerSeen: (
    cid: string,
    w: PeerSeenWindow,
  ) => Promise<WriteOutcome>;
  findContactId: (pk: string) => string | null;
  getPeerSeenWindow: (cid: string) => PeerSeenWindow | null;
  identitySinceSec: number | null;
  isBlockedPubkey: (pk: string) => boolean;
  nowSec: number;
  recordSentSeenReceipt: (pk: string, upTo: number, since: number) => boolean;
}
export const applySeenReceiptReceived = (
  ev: LSTR.SeenReceiptReceived,
  ctx: SeenReceiptInboxContext,
): Promise<WriteOutcome> => {
  if (ctx.isBlockedPubkey(ev.from)) return FOR_NOW;
  if (ctx.identitySinceSec !== null && ev.sentAt < ctx.identitySinceSec)
    return NO_WRITE;
  const cid = ctx.findContactId(ev.from);
  if (cid === null) return FOR_NOW;
  const cur = ctx.getPeerSeenWindow(cid);
  const upTo = Math.min(ev.seenUpToSec, ctx.nowSec + 86_400);
  if (ev.sinceSec >= upTo || (cur && upTo <= cur.seenUpToSec)) return NO_WRITE;
  return ctx.advanceContactPeerSeen(cid, {
    sinceSec: ev.sinceSec,
    seenUpToSec: upTo,
  });
};
export const applyOwnSeenReceiptConfirmed = (
  ev: LSTR.OwnSeenReceiptConfirmed,
  ctx: SeenReceiptInboxContext,
): Promise<WriteOutcome> =>
  ctx.recordSentSeenReceipt(ev.to, ev.seenUpToSec, ev.sinceSec)
    ? NO_WRITE
    : FOR_NOW;
