import { useAtomValue, wrapInboxCaughtUpAtom } from "@linky-fit/linkstr-react";
import { useBankPaymentOffers } from "@linky-fit/linky-core/react/messages/useBankPaymentOffers";

type Params = Omit<
  Parameters<typeof useBankPaymentOffers>[0],
  "active" | "leaveDueOffersToExpiry"
> & { readonly networkEnabled: boolean };

/** Runs offer watchers once the inbox caught up so deadlines passed while away see answers first. */
export const useProxyPaymentOffers = ({ networkEnabled, ...p }: Params) => {
  const caughtUp = useAtomValue(wrapInboxCaughtUpAtom);
  return useBankPaymentOffers({
    ...p,
    active: networkEnabled && caughtUp,
    leaveDueOffersToExpiry: true,
  });
};
