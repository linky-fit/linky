import { ContactId, type ConversationsRepository } from "@linky-fit/linksync";
import { Effect } from "effect";
import { useRef } from "react";
import type { PeerSeenWindow } from "../../lib/seenReceiptInbox";
import type { SentSeenReceipts } from "../../lib/sentSeenReceipts";
import { NO_WRITE, runWrite } from "../../lib/storeWrite";

type PeerContact = {
  readonly id: string;
  readonly chatPeerSeenSinceSec?: number | null | undefined;
  readonly chatPeerSeenAtSec?: number | null | undefined;
};
const okSec = (n: number) => Number.isSafeInteger(n) && n > 0;
export const usePeerSeenWindows = (p: {
  contacts: readonly PeerContact[];
  conversations: ConversationsRepository;
  sentReceipts?: SentSeenReceipts | undefined;
}) => {
  const wRef = useRef(new Map<string, PeerSeenWindow>());
  const sRef = useRef(new Map<string, number>());
  const { conversations: cv, sentReceipts: sr } = p;
  return {
    sentUpToSecByPubkeyRef: sRef,
    recordSentSeenReceipt: (pk: string, up: number, since: number) => {
      const k = pk.trim();
      if (!k) return false;
      const m = sRef.current;
      if (up > (m.get(k) ?? 0)) m.set(k, up);
      return sr?.record(k, { sinceSec: since, seenUpToSec: up }) ?? false;
    },
    getPeerSeenWindow: (cid: string): PeerSeenWindow | null => {
      const r = p.contacts.find((c) => c.id.trim() === cid);
      const [s, a] = [r?.chatPeerSeenSinceSec ?? 0, r?.chatPeerSeenAtSec ?? 0];
      const st = s > 0 && a > s ? { sinceSec: s, seenUpToSec: a } : null;
      const w = wRef.current.get(cid);
      return !w ? st : !st || w.seenUpToSec >= st.seenUpToSec ? w : st;
    },
    advanceContactPeerSeen: (cid: string, w: PeerSeenWindow) => {
      const id = ContactId.fromUnknown(cid);
      const atSec = w.seenUpToSec;
      if (!id.ok || !okSec(atSec)) return NO_WRITE;
      const sinceSec = okSec(w.sinceSec) ? w.sinceSec : null;
      const map = wRef.current;
      map.set(cid, w);
      const set = (c: { id: Parameters<typeof cv.setPeerSeen>[0] }) =>
        cv.setPeerSeen(c.id, { sinceSec, atSec });
      const out = runWrite(Effect.flatMap(cv.ensureDirect(id.value), set));
      const warn = "[linky][conversations] peer seen write failed";
      void out.then((r) => !r.ok && (map.delete(cid), console.warn(warn, r)));
      return out;
    },
  };
};
