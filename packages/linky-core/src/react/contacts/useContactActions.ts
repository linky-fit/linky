import { decodeNpub, type Pubkey } from "@linky-fit/linkstr";
import type { ContactId } from "@linky-fit/linksync";
import {
  RegistryContext,
  useAtomSet,
  useAtomSuspense,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import React from "react";
import { reportAppLog } from "../../inspector/appLog";
import { blockPubkey, unblockPubkey } from "../../lib/blockList";
import {
  buildUnknownContactId,
  normalizePubkeyHex,
} from "../../lib/contactIdentity";
import {
  pendingUnknownContactAddAtom,
  unknownNamesAtom,
} from "../../state/contacts/chatContacts";
import { contactsCommandsAtom } from "../../state/contacts/commands";
import {
  contactFormAtom,
  contactNewPrefillAtom,
  contactNewStepAtom,
  makeEmptyContactForm,
} from "../../state/contacts/contactForm";
import { syncMuteListAtom } from "../../state/contacts/muteList";
import { profileCacheAtom } from "../../state/contacts/profiles";
import { contactsAtom } from "../../state/contacts/readModel";
import { platformAtom } from "../../state/platform";
import { currentNpubAtom, currentNsecAtom } from "../../state/session/session";
import {
  contactPaymentIntentAtom,
  payAmountAtom,
} from "../../state/wallet/contactPay";
import { isDeletedContact } from "../../utils/contactName";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { useMessageWrites } from "../messages/useMessageWrites";
import { useMessagesCommands } from "../messages/useMessagesCommands";
import { useSetNavIntent } from "../navIntents";
import { usePushToast, useSetStatus, useTranslation } from "../shell";
import type { ContactsNavigate } from "./contactsDestination";
import {
  useConversationsRepository,
  useUnknownSendersRepository,
} from "../useLinksync";
import type { ContactSearchCandidate } from "./useContactCandidates";
import { useContacts, type ChatSelectedContact } from "./useDisplayContacts";
import { useSaveNpubContact } from "./useSaveNpubContact";

/** Empties the new/edit contact form. */
export const useClearContactForm = () => {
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
export const useCloseContactDetail = (navigate: ContactsNavigate) => {
  const clearContactForm = useClearContactForm();
  return React.useCallback(() => {
    clearContactForm();
    navigate({ kind: "contacts" });
  }, [clearContactForm, navigate]);
};

/** Opens the pay screen for a saved contact; `fromChat` makes back return to the conversation. */
export const useOpenContactPay = (navigate: ContactsNavigate) => {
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
      navigate({ kind: "contactPay", id: knownContact.id });
    },
    [contacts, navigate, setContactPayBackToChat, setContactPaymentIntent],
  );
};

/** Blocks or unblocks a pubkey on this device and publishes the mute list, best effort. */
export const useSetPubkeyBlocked = () => {
  const { kv } = useAtomValue(platformAtom);
  const currentNsec = useAtomValue(currentNsecAtom);
  const syncMuteList = useAtomValue(syncMuteListAtom);
  return React.useCallback(
    (pubkey: Pubkey, blocked: boolean) => {
      if (blocked) blockPubkey(kv, pubkey);
      else unblockPubkey(kv, pubkey);
      reportAppLog({
        tag: blocked ? "blockList.blocked" : "blockList.unblocked",
        summary: blocked ? "Blocked a pubkey" : "Unblocked a pubkey",
        links: { pubkey: [pubkey] },
        payload: { pubkey },
      });
      // The local block list applies either way; the mute list is best effort.
      if (currentNsec) void syncMuteList();
    },
    [currentNsec, kv, syncMuteList],
  );
};

export const contactPubkey = (
  npub: string | null | undefined,
): Pubkey | null => {
  const normalized = normalizeNpubIdentifier(npub ?? "");
  return normalized ? decodeNpub(normalized) : null;
};

/**
 * Blocks a contact's npub, first deleting the contact unless it already is
 * deleted when the block runs; the toast that follows offers to undo both.
 */
const useBlockContact = (navigate: ContactsNavigate) => {
  const registry = React.useContext(RegistryContext);
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const pushToast = usePushToast();
  const contactsCommands = useAtomSuspense(contactsCommandsAtom).value;
  const setPubkeyBlocked = useSetPubkeyBlocked();
  const closeContactDetail = useCloseContactDetail(navigate);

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
  navigate: ContactsNavigate,
): (() => void) | null => {
  const contacts = useContacts();
  const blockContact = useBlockContact(navigate);
  const contact = contacts.find((row) => row.id === id);
  const pubkey = contactPubkey(contact?.npub);
  if (!id || !contact || !pubkey) return null;
  return () => void blockContact(id, pubkey);
};

// Deleting runs on one click; the toast that follows offers to undo it, or
// to go further and block the contact.
export const useDeleteContact = (navigate: ContactsNavigate) => {
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const pushToast = usePushToast();
  const contacts = useContacts();
  const contactsCommands = useAtomSuspense(contactsCommandsAtom).value;
  const closeContactDetail = useCloseContactDetail(navigate);
  const blockContact = useBlockContact(navigate);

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

/** Opens the new-contact form, empty or with the prefill a payment left. */
export const useOpenNewContactPage = (navigate: ContactsNavigate) => {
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
            groupInput: "",
            groups: [],
          }
        : makeEmptyContactForm(),
      initial: null,
    }));
    navigate({ kind: "contactNew" });
  }, [navigate, registry]);
};

/**
 * Opens a found profile without saving it: the user's own profile, a saved
 * contact's conversation, or else a conversation with them as an unknown sender.
 */
export const useOpenContactCandidate = (navigate: ContactsNavigate) => {
  const openContactDetail = useOpenContactDetail(navigate);
  const setUnknownNames = useAtomSet(unknownNamesAtom);
  const setProfileCache = useAtomSet(profileCacheAtom);
  return React.useCallback(
    (candidate: ContactSearchCandidate) => {
      if (candidate.isSelf) {
        navigate({ kind: "profile" });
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
      navigate({ kind: "chat", id: chatId });
    },
    [navigate, openContactDetail, setProfileCache, setUnknownNames],
  );
};

/** Opens a contact from the list: its conversation, or its page or pay screen without an npub. */
export const useOpenContactDetail = (navigate: ContactsNavigate) => {
  const contacts = useContacts();
  const openContactPay = useOpenContactPay(navigate);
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
        navigate({ kind: "chat", id: contactId });
        return;
      }

      const knownContact =
        contacts.find((row) => row.id.trim() === contactId) ?? null;
      if (!knownContact) {
        navigate({ kind: "contacts" });
        return;
      }

      const npub = (knownContact.npub ?? "").trim();
      const ln = (knownContact.lnAddress ?? "").trim();
      if (!npub) {
        if (ln) {
          openContactPay(knownContact.id);
          return;
        }
        navigate({ kind: "contact", id: knownContact.id });
        return;
      }
      navigate({ kind: "chat", id: knownContact.id });
    },
    [contacts, navigate, openContactPay, setContactPayBackToChat],
  );
};

const useRemoveContactMessages = () =>
  useMessageWrites({
    conversations: useConversationsRepository(),
    unknownSenders: useUnknownSendersRepository(),
  }).removeLocalNostrMessagesByContactId;

/** Saving or blocking the unknown sender whose conversation is open. */
export const useUnknownSenderActions = (
  selectedChatContact: ChatSelectedContact | null,
  navigate: ContactsNavigate,
) => {
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const saveNpubContact = useSaveNpubContact();
  const messagesCommands = useMessagesCommands();
  const setPendingUnknownContactAdd = useAtomSet(pendingUnknownContactAddAtom);
  const setPubkeyBlocked = useSetPubkeyBlocked();
  const removeLocalNostrMessagesByContactId = useRemoveContactMessages();

  const addUnknownContactFromChat = React.useCallback(async () => {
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
      navigate({ kind: "chat", id: saved.contact.id });
      return;
    }
    setPendingUnknownContactAdd({
      sourceContactId: contactId,
      targetNpub: npub,
    });
  }, [
    messagesCommands,
    navigate,
    saveNpubContact,
    selectedChatContact,
    setPendingUnknownContactAdd,
    setStatus,
    t,
  ]);

  const blockUnknownContactFromChat = React.useCallback(async () => {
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
    navigate({ kind: "contacts" });
  }, [
    navigate,
    removeLocalNostrMessagesByContactId,
    selectedChatContact,
    setPubkeyBlocked,
    setStatus,
    t,
  ]);

  return { addUnknownContactFromChat, blockUnknownContactFromChat };
};

/** Opens the npub a message mentions: its contact, the own profile, or a new contact. */
export const useOpenNpubMessageContact = (navigate: ContactsNavigate) => {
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
        navigate({ kind: "contact", id: existing.id });
        return;
      }

      const myNpub = normalizeNpubIdentifier(currentNpub ?? "");
      if (myNpub && myNpub === npub) {
        navigate({ kind: "profile" });
        return;
      }

      const saved = saveNpubContact(npub);
      if (!saved) return;
      openSavedContact(saved.npub);
      setStatus(t("contactSaved"));
    },
    [
      contacts,
      currentNpub,
      navigate,
      openSavedContact,
      saveNpubContact,
      setStatus,
      t,
    ],
  );
};
