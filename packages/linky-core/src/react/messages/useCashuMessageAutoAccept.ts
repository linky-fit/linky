import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { decodeBankPaymentOffer as isOffer } from "@linky-fit/proxy-payment";
import type React from "react";
import { useEffect } from "react";
import { reportAppLog } from "../../inspector/appLog";
import * as Auto from "../../lib/autoAcceptedCashuMessages";
import { paymentRequestIdOfPayment } from "../../lib/paymentRequestMessage";
import { requestIdFulfilledBy as ful } from "../../lib/paymentRequestStatus";
import { parsePrivateImageMessage as isImg } from "../../lib/privateImageMessage";
import { messagesByContactAtom } from "../../state/messages/readModel";
import type { LocalNostrMessage as Msg } from "../../types/appTypes";
import type { SaveCashuFromTextOptions as SaveOpts } from "../wallet/useSaveCashuFromText";

const logLink = (ok: boolean, m: Msg, paymentRequest: string) => {
  const [r, contact] = [m.rumorId, m.contactId];
  const links = { paymentRequest, contact, ...(r && { rumor: r }) };
  reportAppLog({
    tag: `paymentRequest.payment${ok ? "Linked" : "Unlinked"}`,
    summary: ok
      ? "Linked an incoming payment to the user's payment request"
      : "An incoming payment names a request id the user did not send in this conversation",
    links,
    payload: null,
  });
};
export const useCashuMessageAutoAccept = (p: {
  autoAcceptedChatMessageIdsRef: React.MutableRefObject<Set<string>>;
  cashuIsBusy: boolean;
  cashuTokensHydratedRef: React.MutableRefObject<boolean>;
  chatOpen: boolean;
  chatMessages: readonly Msg[];
  getCashuTokenMessageInfo: (
    text: string,
  ) => { isHiddenTestMint: boolean; isValid: boolean; tokenRaw: string } | null;
  isCashuTokenKnownAny: (tokenRaw: string) => boolean;
  isCashuTokenStored: (tokenRaw: string) => boolean;
  kv: KeyValueStorage;
  nostrBootstrapReady: boolean;
  nostrMessagesRecent: readonly Msg[];
  saveCashuFromText: (text: string, options?: SaveOpts) => Promise<void>;
}) => {
  const { messagesByContactId: byCid } = useAtomValue(messagesByContactAtom);
  const ready = !p.cashuIsBusy && p.nostrBootstrapReady;
  useEffect(() => {
    if (!ready || !p.cashuTokensHydratedRef.current) return;
    const { isCashuTokenKnownAny: known, isCashuTokenStored: stored } = p;
    const seen = p.autoAcceptedChatMessageIdsRef.current;
    const mark = Auto.markCashuAutoAcceptResolved;
    const scan = (msgs: readonly Msg[]) => {
      let resolved: ReadonlySet<string> | null = null;
      for (const m of msgs) {
        if (m.direction !== "in") continue;
        const [k, c] = [Auto.cashuAutoAcceptKey(m), m.content];
        if (!k || seen.has(k) || isOffer(c) || isImg(c)) continue;
        const info = p.getCashuTokenMessageInfo(c);
        if (!info || info.isHiddenTestMint) continue;
        resolved ??= Auto.readResolvedCashuAutoAcceptKeys(p.kv);
        const rid = m.id.trim();
        if (resolved.has(k) || (rid !== "" && resolved.has(rid))) continue;
        seen.add(k);
        const tok = info.tokenRaw;
        if (!info.isValid || known(tok) || stored(tok)) continue;
        const contactId = m.contactId.trim();
        const requestId = paymentRequestIdOfPayment(c);
        const hist = byCid.get(contactId) ?? [];
        if (requestId) logLink(ful(m, hist) !== null, m, requestId);
        const onResolved = (r: string) => r === "terminal" && mark(p.kv, m);
        return void p.saveCashuFromText(tok, {
          automatic: true,
          ...(contactId && { contactId }),
          ...(requestId && { requestId }),
          onResolved,
        });
      }
    };
    if (p.chatOpen) scan([...p.chatMessages].reverse());
    scan(p.nostrMessagesRecent);
  }, [byCid, p, ready]);
};
