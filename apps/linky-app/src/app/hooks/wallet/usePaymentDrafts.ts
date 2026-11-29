import type { ContactId } from "@linky-fit/linksync";
import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import type { Route } from "../../../types/route";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { lnAddressPayAtom } from "@linky-fit/linky-core/state/wallet/contactPay";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";

/** The lightning address pay screen's amount and note, with `useState`-style setters. */
export const useLnAddressPayDraft = () => {
  const [draft, setDraft] = useAtom(lnAddressPayAtom);
  const setters = React.useMemo(
    () => ({
      setLnAddressPayAmount: (action: React.SetStateAction<string>) =>
        setDraft((current) => ({
          ...current,
          amount:
            typeof action === "function" ? action(current.amount) : action,
        })),
      setLnAddressPayNote: (note: string) =>
        setDraft((current) => ({ ...current, note })),
      setLnAddressPayContactId: (contactId: ContactId | null) =>
        setDraft((current) => ({ ...current, contactId })),
      setLnAddressPay: (pay: {
        amount: string;
        note: string;
        contactId: ContactId;
      }) => setDraft(pay),
    }),
    [setDraft],
  );
  return {
    lnAddressPayAmount: draft.amount,
    lnAddressPayContactId: draft.contactId,
    lnAddressPayNote: draft.note,
    ...setters,
  };
};

// Only a contact the user chose to pay; a lightning address never identifies one.
export const useKnownLnAddressPayContact = (routeKind: Route["kind"]) => {
  const contactId = useAtomValue(lnAddressPayAtom, (draft) => draft.contactId);
  const contacts = useAtomValue(contactsAtom);
  const nostrPictureByNpub = useNostrPictureByNpub();
  const knownLnAddressPayContact = React.useMemo(
    () =>
      routeKind === "lnAddressPay" && contactId
        ? (contacts.find((contact) => contact.id === contactId) ?? null)
        : null,
    [contactId, contacts, routeKind],
  );
  const knownLnAddressPayContactPictureUrl = React.useMemo(() => {
    const npub = normalizeNpubIdentifier(knownLnAddressPayContact?.npub ?? "");
    return contactPictureUrl(npub, nostrPictureByNpub);
  }, [knownLnAddressPayContact, nostrPictureByNpub]);
  return { knownLnAddressPayContact, knownLnAddressPayContactPictureUrl };
};
