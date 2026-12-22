import type { ContactReport } from "@linky-fit/linkstr";
import { useAtomSuspense, useAtomValue } from "@linky-fit/linkstr-react";
import { Atom } from "effect/reactivity";
import { reportKey, type ReportTarget } from "../../lib/contactReports";
import { runWrite } from "../../lib/storeWrite";
import { contactsCommandsAtom } from "../../state/contacts/commands";
import { logModeration, ownReportsAtom } from "../../state/contacts/reports";
import { currentPubkeyAtom } from "../../state/session/session";
import { contactReportsRepositoryAtom } from "../../state/session/store";
import { isDeletedContact } from "../../utils/contactName";
import { useSetListingHidden } from "../collaboration/useListingMarks";
import { contactPubkey, useSetPubkeyBlocked } from "./useContactActions";
import { useContacts } from "./useDisplayContacts";

export const moderationTargetAtom = Atom.make<ReportTarget | null>(null);

export const useModeration = (target: ReportTarget) => {
  const owner = useAtomValue(currentPubkeyAtom);
  const reports = useAtomValue(ownReportsAtom);
  const previous = reports?.find((r) => reportKey(r) === reportKey(target));
  const repo = useAtomSuspense(contactReportsRepositoryAtom).value;
  const commands = useAtomSuspense(contactsCommandsAtom).value;
  const contacts = useContacts();
  const setBlocked = useSetPubkeyBlocked();
  const hide = useSetListingHidden();
  const act = async (action: "block" | "report" | "withdraw") => {
    if (!owner || target.author === owner || !reports) return null;
    if (action === "withdraw") {
      if (!previous) return null;
      const result = await runWrite(repo.withdraw(owner, previous));
      if (result.ok) logModeration(action, target);
      return result;
    }
    if (target.listingId) {
      const hidden = await hide(target.author, target.listingId, true);
      if (!hidden.ok) return hidden;
    } else {
      const contact = contacts.find(
        (row) =>
          !isDeletedContact(row) && contactPubkey(row.npub) === target.author,
      );
      if (contact) {
        const deleted = await commands.deleteContact(contact.id);
        if (!deleted.ok) return deleted;
      }
      setBlocked(target.author, true);
    }
    if (action === "block") return { ok: true } as const;
    const report: ContactReport = { ...target, at: Date.now() };
    const result = await runWrite(repo.save(owner, report));
    if (result.ok) logModeration(action, target);
    return result;
  };
  return { act, previous, ready: !!owner && !!reports };
};
