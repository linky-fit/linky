import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import { getBankPaymentOfferCurrency } from "@linky-fit/proxy-payment";
import React from "react";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import { useContactsListView as useContactsListViewOn } from "@linky-fit/linky-core/react/contacts/useContactsList";
import { useProxyPaymentCurrenciesOf } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import {
  contactsFilterOpenAtom,
  contactsSearchInputRefAtom,
} from "@linky-fit/linky-core/state/contacts/contactsList";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { useRouting } from "../../../hooks/useRouting";
import { useRecentBankPaymentOfferOutcomes } from "@linky-fit/linky-core/react/messages/useBankPaymentOffers";

export { statusFilterSummary } from "@linky-fit/linky-core/react/contacts/useContactsList";

export const useToggleContactsFilter = () => {
  const [contactsFilterOpen, setContactsFilterOpen] = useAtom(
    contactsFilterOpenAtom,
  );
  const contactsSearchInputRef = useAtomValue(contactsSearchInputRefAtom);
  return React.useCallback(() => {
    setContactsFilterOpen(!contactsFilterOpen);
    if (contactsFilterOpen) return;
    requestAnimationFrame(() => {
      contactsSearchInputRef.current?.focus();
    });
  }, [contactsFilterOpen, contactsSearchInputRef, setContactsFilterOpen]);
};

/** The contacts tab's filter options and its pinned, conversation and other sections. */
export const useContactsListView = () =>
  useContactsListViewOn(useRouting().kind === "contacts");

/**
 * The contacts the bank QR's currency can be offered to, in the contacts
 * tab's order, with their pictures and how earlier offers went.
 */
export const useBankPaymentOfferContacts = (spdPayload: string) => {
  const { visibleContacts } = useContactsListView();
  const currenciesOf = useProxyPaymentCurrenciesOf();
  const nostrPictureByNpub = useNostrPictureByNpub();
  const recentBankPaymentOfferOutcomesByContactId =
    useRecentBankPaymentOfferOutcomes();
  const bankPaymentOfferCurrency = getBankPaymentOfferCurrency(spdPayload);

  return React.useMemo(() => {
    if (!bankPaymentOfferCurrency) return [];

    const sortedContacts = [
      ...visibleContacts.pinned,
      ...visibleContacts.conversations,
      ...visibleContacts.others,
    ];
    return sortedContacts.flatMap((contact) => {
      const normalizedNpub = normalizeNpubIdentifier(contact.npub ?? "");
      if (!normalizedNpub) return [];
      if (!currenciesOf(normalizedNpub).includes(bankPaymentOfferCurrency)) {
        return [];
      }

      return [
        {
          ...contact,
          pictureUrl: contactPictureUrl(normalizedNpub, nostrPictureByNpub),
          recentBankPaymentOfferOutcomes:
            recentBankPaymentOfferOutcomesByContactId.get(
              (contact.id ?? "").trim(),
            ) ?? [],
        },
      ];
    });
  }, [
    bankPaymentOfferCurrency,
    currenciesOf,
    recentBankPaymentOfferOutcomesByContactId,
    nostrPictureByNpub,
    visibleContacts.pinned,
    visibleContacts.conversations,
    visibleContacts.others,
  ]);
};
