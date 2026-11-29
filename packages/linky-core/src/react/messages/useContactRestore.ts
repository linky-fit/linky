import type { ContactId } from "@linky-fit/linksync";
import {
  RegistryContext,
  useAtomSuspense,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import React from "react";
import { contactsToRestore } from "../../lib/chatUnread";
import { pendingUnknownContactAddAtom } from "../../state/contacts/chatContacts";
import { contactsCommandsAtom } from "../../state/contacts/commands";
import { unreadByContactIdAtom } from "../../state/contacts/contactsList";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";

interface RestorableContact {
  readonly id: ContactId;
  readonly archivedAtSec: number | null;
}

/** Brings back a deleted contact whose conversation got a message after the deletion. */
export const useRestoreContactsWithUnread = ({
  accountHydrated,
  contacts,
}: {
  accountHydrated: boolean;
  contacts: readonly RestorableContact[];
}) => {
  const unreadByContactId = useAtomValue(unreadByContactIdAtom);
  const { restoreContact } = useAtomSuspense(contactsCommandsAtom).value;
  // The in-flight set keeps the effect from repeating the write before the
  // restored row is read back.
  const restoringRef = React.useRef(new Set<string>());
  React.useEffect(() => {
    if (!accountHydrated) return;
    for (const contact of contactsToRestore(contacts, unreadByContactId)) {
      const contactId = contact.id.trim();
      if (restoringRef.current.has(contactId)) continue;
      restoringRef.current.add(contactId);
      void restoreContact(contact.id).finally(() => {
        restoringRef.current.delete(contactId);
      });
    }
  }, [accountHydrated, contacts, restoreContact, unreadByContactId]);
};

interface SavedContact {
  readonly id: string;
  readonly npub?: string | null | undefined;
}

/**
 * Once an unknown sender saved as a new contact is read back, moves their
 * conversation to the contact and calls `onSaved` with its id.
 */
export const usePendingUnknownContactAdd = ({
  contacts,
  reassign,
  onSaved,
}: {
  contacts: readonly SavedContact[];
  reassign: (fromContactId: string, toContactId: string) => Promise<number>;
  onSaved: (contactId: string) => void;
}) => {
  const registry = React.useContext(RegistryContext);
  // Only a contacts change re-checks the pending add, so it is read here
  // rather than subscribed to.
  React.useEffect(() => {
    const pending = registry.get(pendingUnknownContactAddAtom);
    if (!pending) return;

    const existing = contacts.find(
      (contact) =>
        normalizeNpubIdentifier(contact.npub ?? "") === pending.targetNpub &&
        Boolean(contact.id),
    );
    if (!existing?.id) return;

    registry.set(pendingUnknownContactAddAtom, null);
    void reassign(pending.sourceContactId, existing.id);
    onSaved(existing.id);
  }, [contacts, reassign, registry, onSaved]);
};
