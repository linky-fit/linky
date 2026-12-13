import type { TokenTransfer } from "@linky-fit/linkshu";
import { useEffect, useRef } from "react";
import { isOpenTransfer } from "../../lib/cashuTransfers";
import { decodeNpubOnce as dec } from "../../lib/contactIdentity";
import { tokenProofsKey } from "../../lib/tokenText";
import type { CashuTransferLifecycle } from "../../state/linkshu/commands";
import type * as T from "../../types/appTypes";

const keysOf = (ms: readonly T.LocalNostrMessage[]) =>
  new Set(ms.flatMap((m) => tokenProofsKey(m.content) ?? []));
const hasKey = (ks: Set<string>, s: string) => {
  const k = tokenProofsKey(s);
  return k !== null && ks.has(k);
};
export const useTransferCleanup = ({
  chatMessages: c,
  contacts: cs,
  currentNpub: npub,
  lifecycle: lc,
  nostrMessagesLocal: loc,
  nostrMessagesRecent: rec,
  walletTransfers: xs,
}: {
  chatMessages: readonly T.LocalNostrMessage[];
  contacts: readonly T.ContactRowLike[];
  currentNpub: string | null;
  lifecycle: CashuTransferLifecycle | null;
  nostrMessagesLocal: readonly T.LocalNostrMessage[];
  nostrMessagesRecent: readonly T.LocalNostrMessage[];
  walletTransfers: readonly TokenTransfer[];
}) => {
  const triedRef = useRef(new Set<string>());
  useEffect(() => {
    if (!lc) return;
    const sends = xs.filter((t) => t.kind === "send");
    const pend = sends.filter((t) => t.status === "pending");
    if (pend.length) {
      const out = loc.filter(
        (m) => m.direction === "out" && (m.status ?? "sent") !== "pending",
      );
      const ks = keysOf(out);
      for (const t of pend) if (hasKey(ks, t.tokenText)) void lc.forget(t.id);
    }
    const pub = dec(npub ?? "");
    const tried = triedRef.current;
    const open = pub
      ? sends.filter((t) => isOpenTransfer(t) && !tried.has(t.id))
      : [];
    if (!open.length) return;
    const self = new Set(
      cs.flatMap((x) =>
        dec(x.npub ?? "") === pub ? [String(x.id).trim()] : [],
      ),
    );
    self.delete("");
    const ok = (m: T.LocalNostrMessage) =>
      m.direction === "in" || self.has(String(m.contactId ?? "").trim());
    const ks = keysOf([...c, ...rec, ...loc].filter(ok));
    for (const t of open)
      if (hasKey(ks, t.tokenText)) {
        tried.add(t.id);
        void lc.returnToWallet(t.id);
      }
  }, [c, cs, lc, loc, npub, rec, xs]);
};
