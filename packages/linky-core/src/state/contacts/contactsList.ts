import { Option } from "effect";
import { Atom } from "effect/reactivity";
import { collectUnreadNewestIncomingByContactId } from "../../lib/chatUnread";
import { keepUnchangedMap } from "../../utils/structuralSharing";
import { bankPaymentOfferMessagesAtom } from "../messages/bankOffers";
import {
  isShownInChatAtom,
  localMessagesAtom,
  messagesVisibleSinceSecAtom,
} from "../messages/readModel";
import { contactsAtom } from "./readModel";

/** The contacts tab's search text. */
export const contactsSearchAtom = Atom.keepAlive(Atom.make(""));

/** The group, status or archive filter the contacts tab shows, or null for all. */
export const activeContactGroupAtom = Atom.keepAlive(
  Atom.make<string | null>(null),
);

export const contactsFilterOpenAtom = Atom.keepAlive(Atom.make(false));

const makeInputRef = (): { current: HTMLInputElement | null } => ({
  current: null,
});

/** The search field, focused when the filter opens. */
export const contactsSearchInputRefAtom = Atom.keepAlive(
  Atom.readable(makeInputRef),
);

/** The newest unread incoming message per conversation, proxy offers included. */
export const unreadByContactIdAtom = Atom.keepAlive(
  Atom.readable((get) => {
    const lastSeenAtSecByContactId = new Map<string, number>();
    for (const contact of get(contactsAtom)) {
      const contactId = contact.id.trim();
      const lastSeenAtSec = contact.chatLastSeenAtSec ?? 0;
      if (!contactId || !Number.isFinite(lastSeenAtSec) || lastSeenAtSec <= 0) {
        continue;
      }
      lastSeenAtSecByContactId.set(contactId, lastSeenAtSec);
    }
    const isShownInChat = get(isShownInChatAtom);
    const localMessages = get(localMessagesAtom);
    const offers = get(bankPaymentOfferMessagesAtom);
    const visible: Array<(typeof localMessages)[number]> = [];
    for (let i = 0; i < localMessages.length; i += 1) {
      const msg = localMessages[i]!;
      if (isShownInChat(msg)) visible.push(msg);
    }
    for (let i = 0; i < offers.length; i += 1) visible.push(offers[i]!);
    const next = collectUnreadNewestIncomingByContactId(
      visible,
      lastSeenAtSecByContactId,
      get(messagesVisibleSinceSecAtom),
    );
    return keepUnchangedMap(
      Option.getOrUndefined(get.self<ReadonlyMap<string, number>>()),
      next,
    );
  }),
);
