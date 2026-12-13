import type { ContactId } from "@linky-fit/linksync";
import { useAtomSuspense, useAtomValue } from "@linky-fit/linkstr-react";
import { useEffect, useRef } from "react";
import { contactsToRestore } from "../../lib/chatUnread";
import { pendingUnknownContactAddAtom as pendingAtom } from "../../state/contacts/chatContacts";
import { contactsCommandsAtom } from "../../state/contacts/commands";
import { unreadByContactIdAtom } from "../../state/contacts/contactsList";
import { normalizeNpubIdentifier as norm } from "../../utils/nostrNpub";
import { useRegistry } from "../helpers";

type Restorable = {
  readonly id: ContactId;
  readonly archivedAtSec: number | null;
};
export const useRestoreContactsWithUnread = (p: {
  accountHydrated: boolean;
  contacts: readonly Restorable[];
}) => {
  const unread = useAtomValue(unreadByContactIdAtom);
  const { restoreContact } = useAtomSuspense(contactsCommandsAtom).value;
  const busy = useRef(new Set<string>());
  useEffect(() => {
    if (!p.accountHydrated) return;
    for (const c of contactsToRestore(p.contacts, unread)) {
      const id = c.id.trim();
      if (busy.current.has(id)) continue;
      busy.current.add(id);
      void restoreContact(c.id).finally(() => busy.current.delete(id));
    }
  }, [p.accountHydrated, p.contacts, restoreContact, unread]);
};
export const usePendingUnknownContactAdd = (p: {
  contacts: readonly { readonly id: string; readonly npub?: string | null }[];
  reassign: (from: string, to: string) => Promise<number>;
  onSaved: (contactId: string) => void;
}) => {
  const reg = useRegistry();
  const { contacts: cs, onSaved, reassign } = p;
  useEffect(() => {
    const a = reg.get(pendingAtom);
    const hit =
      a && cs.find((c) => c.id && norm(c.npub ?? "") === a.targetNpub);
    if (!a || !hit?.id) return;
    reg.set(pendingAtom, null);
    void (reassign(a.sourceContactId, hit.id), onSaved(hit.id));
  }, [cs, onSaved, reassign, reg]);
};
