import { decodeNpub } from "@linky-fit/linkstr";
import type { ContactId } from "@linky-fit/linksync";
import { useAtom, useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { navigateTo } from "../../../hooks/useRouting";
import type { Route } from "../../../types/route";
import {
  normalizeContactGroups,
  serializeContactGroups,
} from "@linky-fit/linky-core/utils/contactGroups";
import { isDeletedContact } from "@linky-fit/linky-core/utils/contactName";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import type { MessageContactsGroupAssignment } from "../../../components/ChatMessage";
import { runWrite } from "@linky-fit/linky-core/lib/storeWrite";
import {
  pendingContactsGroupAssignmentAtom,
  pendingUnknownContactAddAtom,
  type PendingContactsGroupAssignment,
} from "@linky-fit/linky-core/state/contacts/chatContacts";
import { contactNewStepAtom } from "@linky-fit/linky-core/state/contacts/contactForm";
import { contactGroupsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { normalizePubkeyHex } from "@linky-fit/linky-core/lib/contactIdentity";
import { useMessageWrites } from "@linky-fit/linky-core/react/messages/useMessageWrites";
import { useMessagesCommands } from "@linky-fit/linky-core/react/messages/useMessagesCommands";
import { useSetNavIntent } from "@linky-fit/linky-core/react/navIntents";
import { useSetStatus, useTranslation } from "../shell";
import {
  useContactsRepository,
  useConversationsRepository,
  useUnknownSendersRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import type { ChatSelectedContact } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useSaveNpubContact } from "./useSaveNpubContact";
import {
  useBlockEditedContact as useBlockEditedContactVia,
  useCloseContactDetail as useCloseContactDetailVia,
  useDeleteContact as useDeleteContactVia,
  useOpenContactCandidate as useOpenContactCandidateVia,
  useOpenContactDetail as useOpenContactDetailVia,
  useOpenContactPay as useOpenContactPayVia,
  useOpenNewContactPage as useOpenNewContactPageVia,
  useSetPubkeyBlocked,
} from "@linky-fit/linky-core/react/contacts/useContactActions";
import { navigateToContactsDestination } from "./contactsNavigation";

/** Leaves a contact's screens for the contact list. */
export const useCloseContactDetail = () =>
  useCloseContactDetailVia(navigateToContactsDestination);

/** Opens the pay screen for a saved contact; `fromChat` makes back return to the conversation. */
export const useOpenContactPay = () =>
  useOpenContactPayVia(navigateToContactsDestination);

/** Blocks and deletes the edited contact; null when it has no npub to block. */
export const useBlockEditedContact = (id: ContactId | null) =>
  useBlockEditedContactVia(id, navigateToContactsDestination);

export const useDeleteContact = () =>
  useDeleteContactVia(navigateToContactsDestination);

/** Opens the new-contact form, empty or with the prefill a payment left. */
export const useOpenNewContactPage = () =>
  useOpenNewContactPageVia(navigateToContactsDestination);

/** Opens a found profile without saving it, see the core hook. */
export const useOpenContactCandidate = () =>
  useOpenContactCandidateVia(navigateToContactsDestination);

/** Opens a contact from the list, see the core hook. */
export const useOpenContactDetail = () =>
  useOpenContactDetailVia(navigateToContactsDestination);

export { useSetPubkeyBlocked };

/** Back leaves the details form for the search first, and the page only from there. */
export const useBackFromContactNew = () => {
  const [step, setStep] = useAtom(contactNewStepAtom);
  const closeContactDetail = useCloseContactDetail();
  return React.useCallback(() => {
    if (step === "details") setStep("search");
    else closeContactDetail();
  }, [closeContactDetail, setStep, step]);
};

const useRemoveContactMessages = () =>
  useMessageWrites({
    conversations: useConversationsRepository(),
    unknownSenders: useUnknownSendersRepository(),
  }).removeLocalNostrMessagesByContactId;

/** Saving or blocking the unknown sender whose conversation is open. */
export const useUnknownSenderActions = (
  route: Route,
  selectedChatContact: ChatSelectedContact | null,
) => {
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const saveNpubContact = useSaveNpubContact();
  const messagesCommands = useMessagesCommands();
  const setPendingUnknownContactAdd = useAtomSet(pendingUnknownContactAddAtom);
  const setPubkeyBlocked = useSetPubkeyBlocked();
  const removeLocalNostrMessagesByContactId = useRemoveContactMessages();

  const addUnknownContactFromChat = React.useCallback(async () => {
    if (route.kind !== "chat") return;
    if (!selectedChatContact?.isUnknownContact) return;

    const contactId = selectedChatContact.id.trim();
    const npub = normalizeNpubIdentifier(selectedChatContact.npub ?? "");
    if (!contactId || !npub) {
      setStatus(t("chatUnknownContactAddFailed"));
      return;
    }

    const saved = saveNpubContact(npub);
    if (!saved) return;
    if (!saved.created) {
      void messagesCommands?.reassignContactMessages(
        contactId,
        saved.contact.id,
      );
      setStatus(t("contactSaved"));
      navigateTo({ route: "chat", id: saved.contact.id });
      return;
    }
    setPendingUnknownContactAdd({
      sourceContactId: contactId,
      targetNpub: npub,
    });
  }, [
    messagesCommands,
    route.kind,
    saveNpubContact,
    selectedChatContact,
    setPendingUnknownContactAdd,
    setStatus,
    t,
  ]);

  const blockUnknownContactFromChat = React.useCallback(async () => {
    if (route.kind !== "chat") return;
    if (!selectedChatContact?.isUnknownContact) return;

    const contactId = selectedChatContact.id.trim();
    if (!contactId) return;

    const unknownPubkeyHex = (() => {
      const directPubkey = normalizePubkeyHex(
        selectedChatContact.unknownPubkeyHex,
      );
      if (directPubkey) return directPubkey;

      const normalizedNpub = normalizeNpubIdentifier(
        selectedChatContact.npub ?? "",
      );
      if (!normalizedNpub) return null;

      return decodeNpub(normalizedNpub);
    })();

    if (!unknownPubkeyHex) return;

    setPubkeyBlocked(unknownPubkeyHex, true);

    removeLocalNostrMessagesByContactId(contactId);
    setStatus(t("chatUnknownContactBlocked"));
    navigateTo({ route: "contacts" });
  }, [
    removeLocalNostrMessagesByContactId,
    route.kind,
    selectedChatContact,
    setPubkeyBlocked,
    setStatus,
    t,
  ]);

  return { addUnknownContactFromChat, blockUnknownContactFromChat };
};

/** Opens the npub a message mentions: its contact, the own profile, or a new contact. */
export const useOpenNpubMessageContact = () => {
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const contacts = useContacts();
  const currentNpub = useAtomValue(currentNpubAtom);
  const saveNpubContact = useSaveNpubContact();
  const openSavedContact = useSetNavIntent("openSavedContactNpub");
  return React.useCallback(
    (rawNpub: string) => {
      const npub = normalizeNpubIdentifier(rawNpub);
      if (!npub) return;

      const existing = contacts.find(
        (contact) =>
          !isDeletedContact(contact) &&
          normalizeNpubIdentifier(contact.npub ?? "") === npub,
      );
      if (existing?.id) {
        navigateTo({ route: "contact", id: existing.id });
        return;
      }

      const myNpub = normalizeNpubIdentifier(currentNpub ?? "");
      if (myNpub && myNpub === npub) {
        navigateTo({ route: "profile" });
        return;
      }

      const saved = saveNpubContact(npub);
      if (!saved) return;
      openSavedContact(saved.npub);
      setStatus(t("contactSaved"));
    },
    [contacts, currentNpub, openSavedContact, saveNpubContact, setStatus, t],
  );
};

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
    (rawNpubs: readonly string[], messageId: string) => {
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
        savedContactIds.push(saved.contact.id);
      }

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
      if (groups.length === 0) return;

      const groupName = groups[0] ?? "";
      const groupNamesJson = serializeContactGroups(groups);
      if (
        !groupName ||
        groupName.length > 1000 ||
        !groupNamesJson ||
        groupNamesJson.length > 1000
      ) {
        setStatus(`${t("errorPrefix")}: ${t("group")}`);
        return;
      }

      for (const id of pending.savedContactIds) {
        const result = await runWrite(
          contactsRepository.update(id, {
            groupName,
            groupNamesJson,
          }),
        );
        if (!result.ok) {
          setStatus(`${t("errorPrefix")}: ${result.error}`);
          return;
        }
      }

      setPendingContactsGroupAssignment(null);
      reportContactsAddedToGroup(pending, groups[0] ?? rawGroup);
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
              onAssign: assignPendingContactsToGroup,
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
