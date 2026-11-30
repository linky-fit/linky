import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import { useContactsListView as useContactsListViewOn } from "@linky-fit/linky-core/react/contacts/useContactsList";
import {
  contactsFilterOpenAtom,
  contactsSearchInputRefAtom,
} from "@linky-fit/linky-core/state/contacts/contactsList";
import { useRouting } from "../../../hooks/useRouting";
import { useBankPaymentOfferContacts as useBankPaymentOfferContactsOf } from "@linky-fit/linky-core/react/contacts/useBankPaymentOfferContacts";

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
export const useBankPaymentOfferContacts = (spdPayload: string) =>
  useBankPaymentOfferContactsOf(
    spdPayload,
    useContactsListView().visibleContacts,
  );
