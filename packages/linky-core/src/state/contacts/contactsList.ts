import { Option } from "effect";
import { collectUnreadNewestIncomingByContactId } from "../../lib/chatUnread";
import { keepUnchangedMap } from "../../utils/structuralSharing";
import { bankPaymentOfferMessagesAtom } from "../messages/bankOffers";
import {
  isShownInChatAtom,
  localMessagesAtom,
  messagesVisibleSinceSecAtom,
} from "../messages/readModel";
import { keep, keepRead } from "../platform";
import { contactsAtom } from "./readModel";
export const contactsSearchAtom = keep("");
export const activeContactGroupAtom = keep<string | null>(null);
export const contactsFilterOpenAtom = keep(false);
export const unreadByContactIdAtom = keepRead((get) => {
  const lastSeen = new Map<string, number>();
  for (const c of get(contactsAtom)) {
    const id = c.id.trim();
    const sec = c.chatLastSeenAtSec ?? 0;
    if (id && Number.isFinite(sec) && sec > 0) lastSeen.set(id, sec);
  }
  const visible = [
    ...get(localMessagesAtom).filter(get(isShownInChatAtom)),
    ...get(bankPaymentOfferMessagesAtom),
  ];
  return keepUnchangedMap(
    Option.getOrUndefined(get.self<ReadonlyMap<string, number>>()),
    collectUnreadNewestIncomingByContactId(
      visible,
      lastSeen,
      get(messagesVisibleSinceSecAtom),
    ),
  );
});
