import type { ContactId } from "@linky-fit/linksync";
import { Effect } from "effect";
import React from "react";
import { reportAppLog } from "../../inspector/appLog";
import type { Translate } from "../../i18n/index";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import type { useSaveNpubContact } from "./useSaveNpubContact";

/** Where an app keeps a shared profile link until it can be opened, and how links reach it. */
export interface SharedProfileLinkSource {
  /** The npub of a link that waits from before this mount, if any. */
  readonly readPending: () => string | null;
  readonly savePending: (npub: string) => void;
  readonly clearPending: () => void;
  /** Takes back a link whose peer is not saved while the contacts are not complete, to hand it over again later. */
  readonly defer: (npub: string) => void;
  /** Hands each link that arrives to `accept`, one already there first; returns the unsubscribe. */
  readonly subscribe: (accept: (npub: string) => void) => () => void;
}

interface UseSharedProfileLinkParams {
  accountHydrated: boolean;
  /** Whether every shard of the contacts scope has synced, so a peer the stored contacts lack is not saved yet; asked right before they are read. */
  contactsComplete: Effect.Effect<boolean>;
  contacts: readonly { id: ContactId }[];
  contactsRepository: {
    all: Effect.Effect<readonly { id: ContactId; npub: string | null }[]>;
  };
  currentNpub: string | null;
  openChat: (id: ContactId) => void;
  openProfile: () => void;
  saveNpubContact: ReturnType<typeof useSaveNpubContact>;
  setChatDraftOf: (chatId: ContactId, draft: string) => void;
  source: SharedProfileLinkSource;
  t: Translate;
}

/**
 * Opens a linky.fit profile link (`#add/<npub>`): saves the peer as a contact
 * and opens the conversation with a greeting drafted. A link opened before
 * onboarding waits in the app's source; every link waits for hydration and
 * then looks the peer up in the stored contacts. A peer they lack is saved
 * only once the contacts are complete, so an account finds the contact it
 * already has instead of adding a duplicate.
 */
export const useSharedProfileLink = ({
  accountHydrated,
  contactsComplete,
  contacts,
  contactsRepository,
  currentNpub,
  openChat,
  openProfile,
  saveNpubContact,
  setChatDraftOf,
  source,
  t,
}: UseSharedProfileLinkParams) => {
  const [pendingNpub, setPendingNpub] = React.useState(source.readPending);
  const [openingContactId, setOpeningContactId] =
    React.useState<ContactId | null>(null);

  React.useEffect(
    () =>
      source.subscribe((npub) => {
        source.savePending(npub);
        setPendingNpub(npub);
      }),
    [source],
  );

  React.useEffect(() => {
    if (!pendingNpub || !accountHydrated) return;
    const settle = () => {
      source.clearPending();
      setPendingNpub(null);
    };

    if (pendingNpub === normalizeNpubIdentifier(currentNpub ?? "")) {
      settle();
      openProfile();
      return;
    }
    let superseded = false;
    // Rendered contacts arrive a read after hydration, so a fresh load would miss the stored peer.
    void Effect.runPromise(
      Effect.all([contactsComplete, contactsRepository.all]),
    ).then(([complete, storedContacts]) => {
      if (superseded) return;
      const existing = storedContacts.find(
        (contact) =>
          normalizeNpubIdentifier(contact.npub ?? "") === pendingNpub,
      );
      settle();
      if (existing === undefined && !complete) {
        source.defer(pendingNpub);
        return;
      }
      const saved = existing
        ? {
            contact: existing,
            created: false,
            restored: false,
            npub: pendingNpub,
          }
        : saveNpubContact(pendingNpub);
      if (!saved) return;
      if (saved.created) {
        setChatDraftOf(saved.contact.id, t("sharedProfileGreeting"));
      }
      reportAppLog({
        tag: "contacts.sharedProfileOpened",
        summary: saved.created
          ? "Opened a shared profile link and saved the contact"
          : "Opened a shared profile link of an existing contact",
        links: { contact: saved.contact.id },
        payload: { npub: saved.npub, created: saved.created },
      });
      setOpeningContactId(saved.contact.id);
    });
    return () => {
      superseded = true;
    };
  }, [
    accountHydrated,
    contactsComplete,
    contactsRepository,
    currentNpub,
    openProfile,
    pendingNpub,
    saveNpubContact,
    setChatDraftOf,
    source,
    t,
  ]);

  React.useEffect(() => {
    if (!openingContactId) return;
    if (!contacts.some((contact) => contact.id === openingContactId)) return;
    setOpeningContactId(null);
    openChat(openingContactId);
  }, [contacts, openChat, openingContactId]);
};
