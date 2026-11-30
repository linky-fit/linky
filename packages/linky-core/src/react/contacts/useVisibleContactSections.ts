import React from "react";
import type { ContactRowLike } from "../../types/appTypes";
import { nowSeconds } from "../../utils/time";

type ActiveBankPaymentOfferContacts = (nowSec: number) => {
  contactIds: ReadonlySet<string>;
  nextExpiryAtSec: number | null;
};

interface VisibleContactSections {
  conversations: ContactRowLike[];
  others: ContactRowLike[];
  pinned: ContactRowLike[];
  proxyPayments: ContactRowLike[];
}

/** The contacts tab's sections with the contacts of live proxy payment offers moved into their own, refreshed as the offers expire. */
export const useVisibleContactSections = (
  activeBankPaymentOfferContacts: ActiveBankPaymentOfferContacts,
  visibleContacts: {
    conversations: ContactRowLike[];
    others: ContactRowLike[];
    pinned: ContactRowLike[];
  },
): VisibleContactSections => {
  const [nowSec, setNowSec] = React.useState(() => nowSeconds());
  const activeOffers = React.useMemo(
    () => activeBankPaymentOfferContacts(nowSec),
    [activeBankPaymentOfferContacts, nowSec],
  );

  React.useEffect(() => {
    if (activeOffers.nextExpiryAtSec === null) return;
    const timeoutId = setTimeout(
      () => setNowSec(nowSeconds()),
      Math.max(0, activeOffers.nextExpiryAtSec * 1_000 - Date.now() + 25),
    );
    return () => clearTimeout(timeoutId);
  }, [activeOffers.nextExpiryAtSec]);

  return React.useMemo(() => {
    const isProxyPaymentContact = (contact: ContactRowLike): boolean =>
      contact.isUnknownContact !== true &&
      activeOffers.contactIds.has((contact.id ?? "").trim());
    const proxyPayments = [
      ...visibleContacts.pinned,
      ...visibleContacts.conversations,
      ...visibleContacts.others,
    ].filter(isProxyPaymentContact);

    return {
      conversations: visibleContacts.conversations.filter(
        (contact) => !isProxyPaymentContact(contact),
      ),
      others: visibleContacts.others.filter(
        (contact) => !isProxyPaymentContact(contact),
      ),
      pinned: visibleContacts.pinned.filter(
        (contact) => !isProxyPaymentContact(contact),
      ),
      proxyPayments,
    };
  }, [activeOffers.contactIds, visibleContacts]);
};
