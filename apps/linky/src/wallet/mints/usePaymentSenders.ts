import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import { useDisplayContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import type { ReviewToken } from "@linky-fit/linky-core/state/wallet/mintTrust";

export interface PaymentSender {
  readonly id: string | null;
  readonly name: string;
  readonly uri?: string | undefined;
  readonly notSaved: boolean;
  readonly payments: readonly ReviewToken[];
}

/** Who sent the payments, with those of no known sender under one unknown entry; empty when no sender is known. */
export const usePaymentSenders = (): ((
  payments: readonly ReviewToken[],
) => PaymentSender[]) => {
  const { t } = useTranslation();
  const { displayContactById } = useDisplayContacts();
  const pictures = useNostrPictureByNpub();
  return (payments) => {
    const senders = new Map<
      string | null,
      PaymentSender & { payments: ReviewToken[] }
    >();
    for (const payment of payments) {
      const contact = payment.contactId
        ? displayContactById.get(payment.contactId)
        : undefined;
      const id = contact?.name ? payment.contactId : null;
      const sender = senders.get(id) ?? {
        id,
        name: (id && contact?.name) || t("unknown"),
        uri: (id && contactPictureUrl(contact?.npub, pictures)) || undefined,
        notSaved: !!(id && contact?.isUnknownContact),
        payments: [],
      };
      sender.payments.push(payment);
      senders.set(id, sender);
    }
    const known = [...senders.values()].filter(({ id }) => id !== null);
    const unknown = senders.get(null);
    return known.length && unknown ? [...known, unknown] : known;
  };
};
