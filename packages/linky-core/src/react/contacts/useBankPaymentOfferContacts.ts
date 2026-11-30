import { getBankPaymentOfferCurrency } from "@linky-fit/proxy-payment";
import React from "react";
import { contactPictureUrl } from "../../lib/derivedProfile";
import type { ContactRowLike } from "../../types/appTypes";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { useRecentBankPaymentOfferOutcomes } from "../messages/useBankPaymentOffers";
import { useProxyPaymentCurrenciesOf } from "./useDisplayContacts";
import { useNostrPictureByNpub } from "./useProfileCache";

/** The contacts tab's sections, as `useContactsListView` returns them. */
interface VisibleContacts {
  readonly pinned: readonly ContactRowLike[];
  readonly conversations: readonly ContactRowLike[];
  readonly others: readonly ContactRowLike[];
}

/**
 * The contacts the bank QR's currency can be offered to, in the contacts
 * tab's order, with their pictures and how earlier offers went.
 */
export const useBankPaymentOfferContacts = (
  spdPayload: string,
  visibleContacts: VisibleContacts,
) => {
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
