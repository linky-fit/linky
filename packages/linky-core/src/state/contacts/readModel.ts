import { Option } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import {
  joinContactChatState,
  type ContactWithChatState,
} from "../../lib/contactChatState";
import { getContactGroups } from "../../utils/contactGroups";
import { getContactName, isDeletedContact } from "../../utils/contactName";
import * as SS from "../../utils/structuralSharing";
import { keepRead, selfOf } from "../platform";
import { liveAtom, liveRowsAtom, liveTableAtom } from "../session/live";
import {
  contactsRepositoryAtom,
  conversationsRepositoryAtom,
} from "../session/store";
const contactsRes = liveAtom(contactsRepositoryAtom, (r) => r, "contacts");
export const contactsLoadedAtom = Atom.readable((get) =>
  Option.isSome(AsyncResult.value(get(contactsRes))),
);
export const contactRowsAtom = liveRowsAtom(contactsRes);
export const conversationRowsAtom = liveTableAtom(
  conversationsRepositoryAtom,
  "conversations",
);
const withNormName = (r: ContactWithChatState): ContactWithChatState => {
  const name = getContactName(r);
  return name === (r.name ?? "")
    ? r
    : { ...r, name: name.length > 0 && name.length <= 1000 ? name : null };
};
export const contactsAtom = keepRead((get) =>
  SS.keepUnchangedRows(
    selfOf<ContactWithChatState[]>(get),
    joinContactChatState(get(contactRowsAtom), get(conversationRowsAtom))
      .map(withNormName)
      .sort((a, b) =>
        b.createdAt < a.createdAt ? -1 : b.createdAt > a.createdAt ? 1 : 0,
      ),
  ),
);
type ContactGroups = Readonly<{
  groupCounts: ReadonlyMap<string, number>;
  groupNames: string[];
  ungroupedCount: number;
}>;
export const contactGroupsAtom = keepRead((get): ContactGroups => {
  const counts = new Map<string, number>();
  let ungrouped = 0;
  for (const c of get(contactsAtom)) {
    if (isDeletedContact(c)) continue;
    const gs = getContactGroups(c);
    if (gs.length === 0) ungrouped += 1;
    else for (const g of gs) counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  const names = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([n]) => n);
  const prev = selfOf<ContactGroups>(get);
  return prev !== undefined &&
    prev.ungroupedCount === ungrouped &&
    SS.sameItems(prev.groupNames, names) &&
    SS.keepUnchangedMap(prev.groupCounts, counts) === prev.groupCounts
    ? prev
    : { groupCounts: counts, groupNames: names, ungroupedCount: ungrouped };
});
