import * as LS from "@linky-fit/linkstr";
import { useLinkstrCommands } from "@linky-fit/linkstr-react";
import { Exit } from "effect";
import { useEffect, useMemo } from "react";
import { makeSeenReceiptSender } from "../../lib/seenReceiptSender";
import type { SentSeenReceipts } from "../../lib/sentSeenReceipts";
import type * as AT from "../../types/appTypes";
import { normalizeNpubIdentifier as norm } from "../../utils/nostrNpub";

const sec = LS.UnixSeconds.make;
type Win = { sinceSec: number; seenUpToSec: number };
export const useObservedSeenReceiptSync = (p: {
  chatMessages: readonly AT.LocalNostrMessage[];
  documentVisible: boolean;
  seenReceiptsEnabledAtSec: number | null;
  route: AT.RouteWithOptionalId;
  selectedContact: { id?: string | null; npub?: string | null } | null;
  observedIds: ReadonlySet<string>;
  sentReceipts: SentSeenReceipts | undefined;
}): void => {
  const { sendLatestSeenReceipt: sendLatest } = useLinkstrCommands();
  const n = norm(p.selectedContact?.npub ?? "");
  const [peer, sr] = [n ? LS.decodeNpub(n) : null, p.sentReceipts];
  const sender = useMemo(() => {
    if (peer === null || !sr) return null;
    const mk = (w: Win | null) =>
      w &&
      new LS.SeenReceiptDraft({
        to: peer,
        sinceSec: sec(w.sinceSec),
        seenUpToSec: sec(w.seenUpToSec),
        recipientFirst: true,
      });
    return makeSeenReceiptSender({
      confirmed: () => sr.windowsOf(peer),
      record: (w) => sr.record(peer, w),
      send: (now) =>
        sendLatest(() => mk(now())).then(
          (ex) => Exit.isSuccess(ex) && ex.value !== null,
          () => false,
        ),
      schedule: (fn, ms) => {
        const t = setTimeout(fn, ms);
        return () => clearTimeout(t);
      },
    });
  }, [peer, sendLatest, sr]);
  const cid = (p.selectedContact?.id ?? "").trim();
  const sinceSec = Math.floor(p.seenReceiptsEnabledAtSec ?? 0);
  const onChat = p.documentVisible && p.route.kind === "chat" && cid !== "";
  const ok = onChat && cid === (p.route.id ?? "").trim() && sinceSec > 0;
  const [m, o] = [p.chatMessages, p.observedIds];
  useEffect(() => {
    sender?.update(ok ? { messages: m, observedIds: o, sinceSec } : null);
  }, [m, o, ok, sender, sinceSec]);
  useEffect(() => () => sender?.update(null), [sender]);
};
