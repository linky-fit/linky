import { useAtomValue as useV } from "@linky-fit/linkstr-react";
import type { ContactId } from "@linky-fit/linksync";
import { reportAppLog } from "../../inspector/appLog";
import { runWrite } from "../../lib/storeWrite";
import { pendingContactsGroupAssignmentAtom as PENDING } from "../../state/contacts/chatContacts";
import * as RM from "../../state/contacts/readModel";
import { currentNpubAtom } from "../../state/session/session";
import * as Grp from "../../utils/contactGroups";
import { isDeletedContact } from "../../utils/contactName";
import { useRegistry } from "../helpers";
import { useSetStatus, useTranslation } from "../shell";
import { useContactsRepository } from "../useLinksync";
import { normNpub as norm } from "./useDisplayContacts";
import { useSaveNpubContact } from "./useSaveNpubContact";

export interface MessageContactsGroupAssignment {
  readonly messageId: string;
  readonly contactCount: number;
  readonly groupNames: ReadonlyArray<string>;
  readonly onAssign: (group: string) => void;
  readonly onDismiss: () => void;
}
export const useNpubMessageContacts = () => {
  const [reg, { t }, st] = [useRegistry(), useTranslation(), useSetStatus()];
  const repo = useContactsRepository();
  const save = useSaveNpubContact();
  const pending = useV(PENDING);
  const { groupNames } = useV(RM.contactGroupsAtom);
  const addNpubMessageContacts = (
    raws: readonly string[],
    messageId: string,
  ) => {
    const cs = reg.get(RM.contactsAtom).filter((c) => !isDeletedContact(c));
    const npubs = [
      ...cs.map((c) => norm(c.npub)),
      norm(reg.get(currentNpubAtom)),
    ];
    const known = new Set(npubs.filter((v) => v !== null));
    const ids: ContactId[] = [];
    for (const raw of raws) {
      const npub = norm(raw);
      if (!npub || known.has(npub)) continue;
      known.add(npub);
      const saved = save(npub);
      if (!saved) return;
      if (saved.created || saved.restored) ids.push(saved.contact.id);
    }
    if (!ids.length) return;
    reg.set(PENDING, { messageId, savedContactIds: ids });
    st(t("contactsSaved").replace("{count}", String(ids.length)));
  };
  const assign = async (rawGroup: string) => {
    const p = reg.get(PENDING);
    if (!p) return;
    const gs = Grp.normalizeContactGroups([rawGroup]);
    const [groupName, groupNamesJson] = [
      gs[0] ?? "",
      Grp.serializeContactGroups(gs),
    ];
    if (!groupName) return;
    const bad =
      groupName.length > 1000 ||
      !groupNamesJson ||
      groupNamesJson.length > 1000;
    if (bad) return st(`${t("errorPrefix")}: ${t("group")}`);
    for (const id of p.savedContactIds) {
      const r = await runWrite(repo.update(id, { groupName, groupNamesJson }));
      if (!r.ok) return st(`${t("errorPrefix")}: ${r.error}`);
    }
    reg.set(PENDING, null);
    const { savedContactIds: ids, messageId } = p;
    const summary = `${ids.length} contacts from a chat message added to group "${groupName}"`;
    const links = { contact: ids, message: messageId };
    const payload = { contactIds: ids, group: groupName, messageId };
    reportAppLog({ tag: "contacts.addToGroup", summary, links, payload });
    const msg = t("contactsAddedToGroup")
      .replace("{count}", String(ids.length))
      .replace("{group}", gs.join(", "));
    st(msg);
  };
  const contactsGroupAssignment: MessageContactsGroupAssignment | null =
    pending && {
      messageId: pending.messageId,
      contactCount: pending.savedContactIds.length,
      groupNames,
      onAssign: (g) => void assign(g),
      onDismiss: () => reg.set(PENDING, null),
    };
  return { addNpubMessageContacts, contactsGroupAssignment };
};
