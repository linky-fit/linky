import { newMintPaymentCountAtom } from "@linky-fit/linky-core/state/wallet/untrustedReceipts";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useDisplayContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useGroupConversations } from "@linky-fit/linky-core/react/messages/useGroupConversations";
import { blockListAtom } from "@linky-fit/linky-core/state/contacts/blockList";
import { contactsLoadedAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { messagesLoadedAtom } from "@linky-fit/linky-core/state/messages/readModel";
import { useEffect, useRef } from "react";
import { localSeenAtom, unreadDirectAtom } from "../chat/localReadCursor";
import { subscribeWakeups } from "../platform/wakeups";
import { setAppBadge } from "./appBadge";
import { unreadPeers } from "./unreadBadge";

export function UnreadBadgeSync() {
  const { displayContacts } = useDisplayContacts();
  const { groups, me } = useGroupConversations();
  const payments = useAtomValue(newMintPaymentCountAtom);
  const seen = useAtomValue(localSeenAtom);
  const unread = useAtomValue(unreadDirectAtom);
  const blocked = useAtomValue(blockListAtom);
  const contactsLoaded = useAtomValue(contactsLoadedAtom);
  const messagesLoaded = useAtomValue(messagesLoadedAtom);
  const last = useRef<string | null>(null);
  const count = groups?.filter((group) => {
    const latest = group.messages[0];
    return latest && latest.from !== me && latest.sentAt > seen(group.id);
  }).length;

  useEffect(() => {
    if (!me || !contactsLoaded || !messagesLoaded || count === undefined)
      return;
    const badge = {
      recipientPubkey: me,
      peers: unreadPeers(displayContacts, unread, blocked),
      groups: count,
      payments,
    };
    const update = () => void setAppBadge(badge);
    const serialized = JSON.stringify(badge);
    if (serialized !== last.current) {
      last.current = serialized;
      update();
    }
    return subscribeWakeups(update);
  }, [
    me,
    contactsLoaded,
    messagesLoaded,
    count,
    payments,
    displayContacts,
    unread,
    blocked,
  ]);
  return null;
}
