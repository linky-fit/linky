import { isFeatureEnabled } from "../../platform/features";
import { decodeNpub } from "@linky-fit/linkstr";
import { advertisedProxyPaymentCurrencies } from "@linky-fit/proxy-payment";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { Atom } from "effect/reactivity";
import React from "react";
import {
  contactPictureUrl,
  deriveDefaultProfile,
} from "../../lib/derivedProfile";
import type { ProfileStatusCurrency } from "../../lib/nostrStatus";
import { getContactGroups } from "../../utils/contactGroups";
import { formatShortNpub } from "../../utils/formatting";
import { isDeletedContact } from "../../utils/contactName";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { unknownNamesAtom } from "../../state/contacts/chatContacts";
import {
  unknownSendersAtom,
  type UnknownSender,
} from "../../state/contacts/displayContacts";
import { peerListingsAtom } from "../../state/contacts/listings";
import { profileCacheAtom } from "../../state/contacts/profiles";
import { contactsAtom } from "../../state/contacts/readModel";
import { currentNpubAtom } from "../../state/session/session";
import type {
  ContactRowLike,
  ProxyPaymentPayerContact,
} from "../../types/appTypes";
import { useTranslation } from "../shell";

export type DisplayContact = ContactRowLike & {
  isUnknownContact?: boolean;
  unknownPubkeyHex?: string | null;
};

export interface ChatSelectedContact {
  chatPeerSeenAtSec?: number | null;
  chatPeerSeenSinceSec?: number | null;
  groupName?: string | null;
  id: string;
  isUnknownContact?: boolean;
  lnAddress?: string | null;
  name?: string | null;
  npub?: string | null;
  unknownPubkeyHex?: string | null;
}

/** The saved contacts with their conversation's read cursors, newest first. */
export const useContacts = () => useAtomValue(contactsAtom);

/** Profile statuses by npub, as the profile watch last saw them. */
export const useNostrStatusByNpub = () =>
  useAtomValue(profileCacheAtom, (cache) => cache.statusByNpub);

/** The currencies a contact, by npub, pays bank transfers in for their contacts. */
export type ProxyPaymentCurrenciesOf = (
  npub: string,
) => ProfileStatusCurrency[];

/** What each contact offers as proxy payments: their listings document's currencies, else their status's. */
export const useProxyPaymentCurrenciesOf = (): ProxyPaymentCurrenciesOf => {
  const statusByNpub = useNostrStatusByNpub();
  const peers = useAtomValue(peerListingsAtom);
  return React.useCallback(
    (npub) => {
      if (!isFeatureEnabled("proxyPayments")) return [];
      const pubkey = decodeNpub(npub);
      return advertisedProxyPaymentCurrencies(
        pubkey === null ? null : (peers[pubkey]?.document ?? null),
        statusByNpub[npub],
      );
    },
    [peers, statusByNpub],
  );
};

/** A saved or profile name, falling back to a short npub. */
const useContactDisplayName = () => {
  const { t } = useTranslation();
  return React.useCallback(
    (name: string | null, npub: string | null) => {
      const normalizedName = (name ?? "").trim();
      return (
        normalizedName ||
        (npub ? formatShortNpub(npub) : t("unknownContactTitle"))
      );
    },
    [t],
  );
};

/** Saved contacts followed by the unknown senders with a conversation. */
export const useDisplayContacts = () => {
  const contacts = useContacts();
  const unknownSenders = useAtomValue(unknownSendersAtom);
  const contactDisplayName = useContactDisplayName();

  const unknownContactOf = React.useCallback(
    (sender: UnknownSender): DisplayContact & { id: string } => ({
      id: sender.id,
      name: contactDisplayName(sender.profileName, sender.npub),
      npub: sender.npub,
      lnAddress: null,
      groupName: null,
      isUnknownContact: true,
      unknownPubkeyHex: sender.unknownPubkeyHex,
    }),
    [contactDisplayName],
  );
  const unknownContacts = React.useMemo(
    () => unknownSenders.map(unknownContactOf),
    [unknownContactOf, unknownSenders],
  );

  const displayContacts = React.useMemo<DisplayContact[]>(
    () => [...contacts, ...unknownContacts],
    [contacts, unknownContacts],
  );

  const displayContactById = React.useMemo(() => {
    const byId = new Map<string, DisplayContact>();
    for (const contact of displayContacts) {
      const id = (contact.id ?? "").trim();
      if (!id) continue;
      byId.set(id, contact);
    }
    return byId;
  }, [displayContacts]);

  return {
    displayContactById,
    displayContacts,
    unknownContactOf,
    unknownContacts,
  };
};

const contactByNpubAtom = Atom.make((get) => {
  const byNpub = new Map<string, ContactRowLike>();
  for (const contact of get(contactsAtom)) {
    const npub = normalizeNpubIdentifier(contact.npub ?? "");
    if (npub && !byNpub.has(npub)) byNpub.set(npub, contact);
  }
  return byNpub;
});

/** The name and picture a message shows for an npub it mentions. */
export const useNpubMessageContactInfo = () => {
  const contactByNpub = useAtomValue(contactByNpubAtom);
  const unknownNames = useAtomValue(unknownNamesAtom);
  const pictures = useAtomValue(
    profileCacheAtom,
    (cache) => cache.pictureByNpub,
  );
  const currentNpub = useAtomValue(currentNpubAtom);
  const { lang } = useTranslation();
  const contactDisplayName = useContactDisplayName();

  return React.useCallback(
    (rawNpub: string) => {
      const npub = normalizeNpubIdentifier(rawNpub);
      if (!npub) return null;

      const knownContact = contactByNpub.get(npub);
      const derivedProfile = deriveDefaultProfile(npub, lang);
      const displayName = contactDisplayName(
        (knownContact?.name ?? "").trim() || unknownNames[npub] || null,
        npub,
      );
      const pictureUrl = pictures[npub] ?? derivedProfile.pictureUrl ?? null;

      return {
        displayName,
        isSaved:
          Boolean(knownContact) ||
          normalizeNpubIdentifier(currentNpub ?? "") === npub,
        npub,
        pictureUrl,
      };
    },
    [
      contactByNpub,
      currentNpub,
      lang,
      pictures,
      contactDisplayName,
      unknownNames,
    ],
  );
};

/** The contacts a message can mention, with their groups and offered currencies; none while not `enabled`, which skips the work. */
export const useMentionContacts = (enabled: boolean) => {
  const contacts = useContacts();
  const currenciesOf = useProxyPaymentCurrenciesOf();
  return React.useMemo(
    () =>
      (enabled ? contacts : []).flatMap((contact) => {
        const name = (contact.name ?? "").trim();
        const npub = normalizeNpubIdentifier(contact.npub ?? "");
        if (!name || !npub) return [];
        const groupName = (contact.groupName ?? "").trim();
        const groupNames = getContactGroups(contact);
        return [
          {
            name,
            npub,
            groupName: groupName || null,
            groupNames,
            statusNames: currenciesOf(npub),
          },
        ];
      }),
    [contacts, currenciesOf, enabled],
  );
};

/** Contacts who offer proxy payments, with the currencies they offer, by name. */
export const useProxyPaymentPayerContacts = () => {
  const contacts = useContacts();
  const currenciesOf = useProxyPaymentCurrenciesOf();
  const pictures = useAtomValue(
    profileCacheAtom,
    (cache) => cache.pictureByNpub,
  );
  const { lang } = useTranslation();
  return React.useMemo<ProxyPaymentPayerContact[]>(() => {
    const collator = new Intl.Collator(lang, {
      usage: "sort",
      numeric: true,
      sensitivity: "variant",
    });
    return contacts
      .flatMap((contact) => {
        if (isDeletedContact(contact)) return [];
        const npub = normalizeNpubIdentifier(contact.npub ?? "");
        const currencies = npub ? currenciesOf(npub) : [];
        if (currencies.length === 0) return [];
        return [
          {
            contact,
            currencies,
            pictureUrl: contactPictureUrl(npub, pictures),
          },
        ];
      })
      .sort((left, right) =>
        collator.compare(left.contact.name ?? "", right.contact.name ?? ""),
      );
  }, [contacts, currenciesOf, lang, pictures]);
};
