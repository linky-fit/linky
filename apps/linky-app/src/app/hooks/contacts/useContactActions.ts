import { decodeNpub, type Pubkey } from "@linky-fit/linkstr";
import type { ContactId } from "@linky-fit/linksync";
import {
  RegistryContext,
  useAtom,
  useAtomSet,
  useAtomSuspense,
  useAtomValue,
} from "@linky-fit/linkstr-react";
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
import {
  blockPubkey,
  unblockPubkey,
} from "@linky-fit/linky-core/lib/blockList";
import { localStorageKv } from "../../../utils/storage";
import { runWrite } from "@linky-fit/linky-core/lib/storeWrite";
import {
  pendingContactsGroupAssignmentAtom,
  pendingUnknownContactAddAtom,
  unknownNamesAtom,
  type PendingContactsGroupAssignment,
} from "@linky-fit/linky-core/state/contacts/chatContacts";
import { contactsCommandsAtom } from "@linky-fit/linky-core/state/contacts/commands";
import {
  contactFormAtom,
  contactNewPrefillAtom,
  contactNewStepAtom,
  makeEmptyContactForm,
} from "@linky-fit/linky-core/state/contacts/contactForm";
import { syncMuteListAtom } from "@linky-fit/linky-core/state/contacts/muteList";
import { profileCacheAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import {
  contactGroupsAtom,
  contactsAtom,
} from "@linky-fit/linky-core/state/contacts/readModel";
import {
  currentNpubAtom,
  currentNsecAtom,
} from "@linky-fit/linky-core/state/session/session";
import {
  contactPaymentIntentAtom,
  payAmountAtom,
} from "@linky-fit/linky-core/state/wallet/contactPay";
import {
  buildUnknownContactId,
  normalizePubkeyHex,
} from "@linky-fit/linky-core/lib/contactIdentity";
import { useMessageWrites } from "../messages/useMessageWrites";
import { useMessagesCommands } from "../messages/useMessagesCommands";
import { useSetNavIntent } from "../shell/navIntents";
import { usePushToast, useSetStatus, useTranslation } from "../shell";
import {
  useContactsRepository,
  useConversationsRepository,
  useUnknownSendersRepository,
} from "../useLinksync";
import type { ContactSearchCandidate } from "./useContactCandidates";
import type { ChatSelectedContact } from "./useDisplayContacts";
import { useContacts } from "./useDisplayContacts";
import { useSaveNpubContact } from "./useSaveNpubContact";

/** Empties the new/edit contact form. */
const useClearContactForm = () => {
  const setContactForm = useAtomSet(contactFormAtom);
  return React.useCallback(
    () =>
      setContactForm((draft) => ({
        ...draft,
        form: makeEmptyContactForm(),
        editingId: null,
        initial: null,
      })),
    [setContactForm],
  );
};

/** Leaves a contact's screens for the contact list. */
export const useCloseContactDetail = () => {
  const clearContactForm = useClearContactForm();
  return React.useCallback(() => {
    clearContactForm();
    navigateTo({ route: "contacts" });
  }, [clearContactForm]);
};

/** Opens the pay screen for a saved contact; `fromChat` makes back return to the conversation. */
export const useOpenContactPay = () => {
  const contacts = useContacts();
  const setContactPayBackToChat = useSetNavIntent("contactPayBackToChat");
  const setContactPaymentIntent = useAtomSet(contactPaymentIntentAtom);
  return React.useCallback(
    (
      contactId: string,
      fromChat = false,
      intent: "pay" | "request" = "pay",
    ) => {
      const knownContact =
        contacts.find((row) => row.id.trim() === contactId) ?? null;
      if (!knownContact) return;

      setContactPayBackToChat(fromChat ? knownContact.id : null);
      setContactPaymentIntent(intent);
      navigateTo({ route: "contactPay", id: knownContact.id });
    },
    [contacts, setContactPayBackToChat, setContactPaymentIntent],
  );
};

/** Blocks or unblocks a pubkey on this device and publishes the mute list, best effort. */
export const useSetPubkeyBlocked = () => {
  const currentNsec = useAtomValue(currentNsecAtom);
  const syncMuteList = useAtomValue(syncMuteListAtom);
  return React.useCallback(
    (pubkey: Pubkey, blocked: boolean) => {
      if (blocked) blockPubkey(localStorageKv, pubkey);
      else unblockPubkey(localStorageKv, pubkey);
      reportAppLog({
        tag: blocked ? "blockList.blocked" : "blockList.unblocked",
        summary: blocked ? "Blocked a pubkey" : "Unblocked a pubkey",
        links: { pubkey: [pubkey] },
        payload: { pubkey },
      });
      // The local block list applies either way; the mute list is best effort.
      if (currentNsec) void syncMuteList();
    },
    [currentNsec, syncMuteList],
  );
};

const contactPubkey = (npub: string | null | undefined): Pubkey | null => {
  const normalized = normalizeNpubIdentifier(npub ?? "");
  return normalized ? decodeNpub(normalized) : null;
};

/**
 * Blocks a contact's npub, first deleting the contact unless it already is
 * deleted when the block runs; the toast that follows offers to undo both.
 */
const useBlockContact = () => {
  const registry = React.useContext(RegistryContext);
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const pushToast = usePushToast();
  const contactsCommands = useAtomSuspense(contactsCommandsAtom).value;
  const setPubkeyBlocked = useSetPubkeyBlocked();
  const closeContactDetail = useCloseContactDetail();

  return React.useCallback(
    async (id: ContactId, pubkey: Pubkey) => {
      // Read now: a toast runs this seconds later, when a message may have restored the contact.
      const contact = registry.get(contactsAtom).find((row) => row.id === id);
      const deletes = contact !== undefined && !isDeletedContact(contact);
      if (deletes) {
        const result = await contactsCommands.deleteContact(id);
        if (!result.ok) {
          setStatus(`${t("errorPrefix")}: ${result.error}`);
          return;
        }
      }
      setPubkeyBlocked(pubkey, true);
      closeContactDetail();
      pushToast(t("contactBlocked"), {
        actions: [
          {
            label: t("undo"),
            onClick: () => {
              setPubkeyBlocked(pubkey, false);
              if (!deletes) {
                setStatus(t("contactUnblocked"));
                return;
              }
              void contactsCommands
                .restoreContact(id)
                .then((result) =>
                  setStatus(
                    result.ok
                      ? t("contactUnblocked")
                      : `${t("errorPrefix")}: ${result.error}`,
                  ),
                );
            },
          },
        ],
      });
    },
    [
      closeContactDetail,
      contactsCommands,
      pushToast,
      registry,
      setPubkeyBlocked,
      setStatus,
      t,
    ],
  );
};

/** Blocks and deletes the edited contact; null when it has no npub to block. */
export const useBlockEditedContact = (
  id: ContactId | null,
): (() => void) | null => {
  const contacts = useContacts();
  const blockContact = useBlockContact();
  const contact = contacts.find((row) => row.id === id);
  const pubkey = contactPubkey(contact?.npub);
  if (!id || !contact || !pubkey) return null;
  return () => void blockContact(id, pubkey);
};

// Deleting runs on one click; the toast that follows offers to undo it, or
// to go further and block the contact.
export const useDeleteContact = () => {
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const pushToast = usePushToast();
  const contacts = useContacts();
  const contactsCommands = useAtomSuspense(contactsCommandsAtom).value;
  const closeContactDetail = useCloseContactDetail();
  const blockContact = useBlockContact();

  const undoDelete = React.useCallback(
    async (id: ContactId) => {
      const result = await contactsCommands.restoreContact(id);
      setStatus(
        result.ok
          ? t("contactRestored")
          : `${t("errorPrefix")}: ${result.error}`,
      );
    },
    [contactsCommands, setStatus, t],
  );

  return React.useCallback(
    async (id: ContactId) => {
      const pubkey = contactPubkey(contacts.find((row) => row.id === id)?.npub);
      const result = await contactsCommands.deleteContact(id);
      if (!result.ok) {
        setStatus(`${t("errorPrefix")}: ${result.error}`);
        return;
      }
      closeContactDetail();
      const undo = { label: t("undo"), onClick: () => void undoDelete(id) };
      pushToast(t("contactDeleted"), {
        actions: pubkey
          ? [
              undo,
              {
                label: t("blockContact"),
                onClick: () => void blockContact(id, pubkey),
              },
            ]
          : [undo],
      });
    },
    [
      blockContact,
      closeContactDetail,
      contacts,
      contactsCommands,
      pushToast,
      setStatus,
      t,
      undoDelete,
    ],
  );
};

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

/** Opens the new-contact form, empty or with the prefill a payment left. */
export const useOpenNewContactPage = () => {
  const registry = React.useContext(RegistryContext);
  return React.useCallback(() => {
    registry.set(payAmountAtom, "");
    registry.set(contactNewStepAtom, "search");
    const prefill = registry.get(contactNewPrefillAtom);
    registry.set(contactNewPrefillAtom, null);
    registry.update(contactFormAtom, (draft) => ({
      ...draft,
      editingId: null,
      form: prefill
        ? {
            name: prefill.suggestedName ?? "",
            npub: prefill.npub ?? "",
            lnAddress: prefill.lnAddress,
            groups: [],
          }
        : makeEmptyContactForm(),
      initial: null,
    }));
    navigateTo({ route: "contactNew" });
  }, [registry]);
};

/**
 * Opens a found profile without saving it: the user's own profile, a saved
 * contact's conversation, or else a conversation with them as an unknown sender.
 */
export const useOpenContactCandidate = () => {
  const openContactDetail = useOpenContactDetail();
  const setUnknownNames = useAtomSet(unknownNamesAtom);
  const setProfileCache = useAtomSet(profileCacheAtom);
  return React.useCallback(
    (candidate: ContactSearchCandidate) => {
      if (candidate.isSelf) {
        navigateTo({ route: "profile" });
        return;
      }
      if (candidate.existingContactId) {
        openContactDetail({ id: candidate.existingContactId });
        return;
      }
      const chatId = buildUnknownContactId(decodeNpub(candidate.npub));
      if (!chatId) return;
      // A conversation with no messages yet has no other source for the peer's name and picture.
      const { name, npub, pictureUrl } = candidate;
      if (name) setUnknownNames((names) => ({ ...names, [npub]: name }));
      if (pictureUrl)
        setProfileCache((cache) => ({
          ...cache,
          pictureByNpub: { ...cache.pictureByNpub, [npub]: pictureUrl },
        }));
      navigateTo({ route: "chat", id: chatId });
    },
    [openContactDetail, setProfileCache, setUnknownNames],
  );
};

/** Opens a contact from the list: its conversation, or its page or pay screen without an npub. */
export const useOpenContactDetail = () => {
  const contacts = useContacts();
  const openContactPay = useOpenContactPay();
  const setContactPayBackToChat = useSetNavIntent("contactPayBackToChat");
  return React.useCallback(
    (contact: {
      readonly id?: string | null;
      readonly isUnknownContact?: boolean;
    }) => {
      const contactId = (contact.id ?? "").trim();
      if (!contactId) return;

      setContactPayBackToChat(null);

      if (contact.isUnknownContact) {
        navigateTo({ route: "chat", id: contactId });
        return;
      }

      const knownContact =
        contacts.find((row) => row.id.trim() === contactId) ?? null;
      if (!knownContact) {
        navigateTo({ route: "contacts" });
        return;
      }

      const npub = (knownContact.npub ?? "").trim();
      const ln = (knownContact.lnAddress ?? "").trim();
      if (!npub) {
        if (ln) {
          openContactPay(knownContact.id);
          return;
        }
        navigateTo({ route: "contact", id: knownContact.id });
        return;
      }
      navigateTo({ route: "chat", id: knownContact.id });
    },
    [contacts, openContactPay, setContactPayBackToChat],
  );
};
