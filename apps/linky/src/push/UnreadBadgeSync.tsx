import { contactsLoadedAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { messagesLoadedAtom } from "@linky-fit/linky-core/state/messages/readModel";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { newMintPaymentCountAtom } from "@linky-fit/linky-core/state/wallet/untrustedReceipts";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useEffect, useRef } from "react";
import {
  unreadGroupCountAtom,
  unreadPeersAtom,
} from "../chat/unreadConversations";
import { subscribeWakeups } from "../platform/wakeups";
import { setAppBadge } from "./appBadge";

export function UnreadBadgeSync() {
  const me = useAtomValue(currentPubkeyAtom);
  const peers = useAtomValue(unreadPeersAtom);
  const groups = useAtomValue(unreadGroupCountAtom);
  const payments = useAtomValue(newMintPaymentCountAtom);
  const contactsLoaded = useAtomValue(contactsLoadedAtom);
  const messagesLoaded = useAtomValue(messagesLoadedAtom);
  const last = useRef<string | null>(null);

  useEffect(() => {
    if (!me || !contactsLoaded || !messagesLoaded || groups === undefined)
      return;
    const badge = { recipientPubkey: me, peers, groups, payments };
    const update = () => void setAppBadge(badge);
    const serialized = JSON.stringify(badge);
    if (serialized !== last.current) {
      last.current = serialized;
      update();
    }
    return subscribeWakeups(update);
  }, [me, contactsLoaded, messagesLoaded, groups, payments, peers]);
  return null;
}
