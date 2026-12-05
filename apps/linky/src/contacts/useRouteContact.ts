import type { ContactId } from "@linky-fit/linksync";
import { useAtomValue } from "@linky-fit/linkstr-react";
import type { ContactWithChatState } from "@linky-fit/linky-core/lib/contactChatState";
import {
  contactsAtom,
  contactsLoadedAtom,
} from "@linky-fit/linky-core/state/contacts/readModel";
import { useRouteItem } from "../navigation/navigate";

export type SavedContact = ContactWithChatState;

const idOf = (contact: { readonly id: ContactId }) => contact.id;

/** The saved contact the screen's path names, deleted ones included; loading until the contacts were read once. */
export const useRouteContact = (kind: "contact" | "contactEdit") => {
  const contacts = useAtomValue(contactsAtom);
  const loaded = useAtomValue(contactsLoadedAtom);
  return useRouteItem(kind, "id", loaded ? contacts : null, idOf);
};
