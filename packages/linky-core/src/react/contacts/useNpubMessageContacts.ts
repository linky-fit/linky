import type { ContactId } from "@linky-fit/linksync";
import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import { reportAppLog } from "../../inspector/appLog";
import { fitsContactText } from "../../lib/contactFields";
import { runContactWrite } from "../../lib/contactWrite";
import {
  pendingContactsGroupAssignmentAtom,
  type PendingContactsGroupAssignment,
} from "../../state/contacts/chatContacts";
import { contactGroupsAtom } from "../../state/contacts/readModel";
import { currentNpubAtom } from "../../state/session/session";
import {
  normalizeContactGroups,
  serializeContactGroups,
} from "../../utils/contactGroups";
import { isDeletedContact } from "../../utils/contactName";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { useSetStatus, useTranslation } from "../shell";
import { useContactsRepository } from "../useLinksync";
import { useContacts } from "./useDisplayContacts";
import { useSaveNpubContact } from "./useSaveNpubContact";

/** The contacts a message just saved, and what the group picker under it can do with them. */
export interface MessageContactsGroupAssignment {
  readonly messageId: string;
  readonly contactCount: number;
  readonly groupNames: ReadonlyArray<string>;
  readonly onAssign: (group: string) => void;
  readonly onDismiss: () => void;
}

const reportContactsAddedToGroup = (
  pending: PendingContactsGroupAssignment,
  group: string,
): void => {
  const contactIds = pending.savedContactIds;
  reportAppLog({
    tag: "contacts.addToGroup",
    summary: `${contactIds.length} contacts from a chat message added to group "${group}"`,
    links: { contact: contactIds, message: pending.messageId },
    payload: { contactIds, group, messageId: pending.messageId },
  });
};

/** Saving the npubs a message lists, then offering them a group. */
export const useNpubMessageContacts = () => {
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const contacts = useContacts();
  const contactsRepository = useContactsRepository();
  const currentNpub = useAtomValue(currentNpubAtom);
  const saveNpubContact = useSaveNpubContact();
  const { groupNames } = useAtomValue(contactGroupsAtom);
  const [pendingContactsGroupAssignment, setPendingContactsGroupAssignment] =
    useAtom(pendingContactsGroupAssignmentAtom);

  const addNpubMessageContacts = React.useCallback(
    (rawNpubs: ReadonlyArray<string>, messageId: string) => {
      const savedNpubs = new Set(
        contacts.flatMap((contact) => {
          if (isDeletedContact(contact)) return [];
          const npub = normalizeNpubIdentifier(contact.npub ?? "");
          return npub ? [npub] : [];
        }),
      );
      const myNpub = normalizeNpubIdentifier(currentNpub ?? "");
      if (myNpub) savedNpubs.add(myNpub);

      const newNpubs: string[] = [];
      for (const rawNpub of rawNpubs) {
        const npub = normalizeNpubIdentifier(rawNpub);
        if (!npub || savedNpubs.has(npub)) continue;
        savedNpubs.add(npub);
        newNpubs.push(npub);
      }
      if (newNpubs.length === 0) return;

      const savedContactIds: ContactId[] = [];
      for (const npub of newNpubs) {
        const saved = saveNpubContact(npub);
        if (!saved) return;
        // A contact another action saved meanwhile keeps its own groups.
        if (saved.created || saved.restored)
          savedContactIds.push(saved.contact.id);
      }
      if (savedContactIds.length === 0) return;

      setPendingContactsGroupAssignment({ messageId, savedContactIds });
      setStatus(
        t("contactsSaved").replace("{count}", String(savedContactIds.length)),
      );
    },
    [
      contacts,
      currentNpub,
      saveNpubContact,
      setPendingContactsGroupAssignment,
      setStatus,
      t,
    ],
  );

  const closeContactsGroupAssignment = React.useCallback(() => {
    setPendingContactsGroupAssignment(null);
  }, [setPendingContactsGroupAssignment]);

  const assignPendingContactsToGroup = React.useCallback(
    async (rawGroup: string) => {
      const pending = pendingContactsGroupAssignment;
      if (!pending) return;

      const groups = normalizeContactGroups([rawGroup]);
      const groupName = groups[0] ?? "";
      const groupNamesJson = serializeContactGroups(groups);
      if (!groupName) return;
      if (!fitsContactText(groupNamesJson)) {
        setStatus(t("contactGroupsTooLong"));
        return;
      }

      for (const id of pending.savedContactIds) {
        const result = await runContactWrite(
          "save",
          id,
          contactsRepository.update(id, { groupName, groupNamesJson }),
        );
        if (!result.ok) {
          setStatus(t("contactSaveFailed"));
          return;
        }
      }

      setPendingContactsGroupAssignment(null);
      reportContactsAddedToGroup(pending, groupName);
      setStatus(
        t("contactsAddedToGroup")
          .replace("{count}", String(pending.savedContactIds.length))
          .replace("{group}", groups.join(", ")),
      );
    },
    [
      contactsRepository,
      pendingContactsGroupAssignment,
      setPendingContactsGroupAssignment,
      setStatus,
      t,
    ],
  );

  const contactsGroupAssignment =
    React.useMemo<MessageContactsGroupAssignment | null>(
      () =>
        pendingContactsGroupAssignment
          ? {
              messageId: pendingContactsGroupAssignment.messageId,
              contactCount:
                pendingContactsGroupAssignment.savedContactIds.length,
              groupNames,
              onAssign: (group) => void assignPendingContactsToGroup(group),
              onDismiss: closeContactsGroupAssignment,
            }
          : null,
      [
        assignPendingContactsToGroup,
        closeContactsGroupAssignment,
        groupNames,
        pendingContactsGroupAssignment,
      ],
    );

  return { addNpubMessageContacts, contactsGroupAssignment };
};
