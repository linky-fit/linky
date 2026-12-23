import { savedGroupsAtom } from "@linky-fit/linky-core/react/messages/useGroupConversations";
import { blockListAtom } from "@linky-fit/linky-core/state/contacts/blockList";
import { unknownSendersAtom } from "@linky-fit/linky-core/state/contacts/displayContacts";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { Atom } from "effect/reactivity";
import { contactPeers, unreadContacts } from "../push/unreadBadge";
import { localSeenAtom, unreadDirectAtom } from "./localReadCursor";

const unreadContactsAtom = Atom.make((get) =>
  unreadContacts(
    [...get(contactsAtom), ...get(unknownSendersAtom)],
    get(unreadDirectAtom),
    get(blockListAtom),
  ),
);

/** The keys of the peers whose direct conversation has an unread incoming message. */
export const unreadPeersAtom = Atom.make((get) =>
  contactPeers(get(unreadContactsAtom)),
);

/** How many group conversations end with an unread incoming message; undefined until they are read. */
export const unreadGroupCountAtom = Atom.make((get) => {
  const me = get(currentPubkeyAtom);
  const seen = get(localSeenAtom);
  return get(savedGroupsAtom)?.filter((group) => {
    const latest = group.messages[0];
    return latest && latest.from !== me && latest.sentAt > seen(group.id);
  }).length;
});

export const hasUnreadConversationsAtom = Atom.make(
  (get) =>
    get(unreadContactsAtom).length > 0 || (get(unreadGroupCountAtom) ?? 0) > 0,
);
