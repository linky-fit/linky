import { useAtomValue, wrapInboxCaughtUpAtom } from "@linky-fit/linkstr-react";
import { useBankPaymentOffers } from "@linky-fit/linky-core/react/messages/useBankPaymentOffers";

type UseProxyPaymentOffersParams = Omit<
  Parameters<typeof useBankPaymentOffers>[0],
  "active" | "leaveDueOffersToExpiry"
> & {
  /** The Nostr runtime may run: hydrated, identity settled, online and in the foreground. */
  readonly networkEnabled: boolean;
};

/**
 * The proxy payment offers. Their watchers (the responder, the staggered
 * sends and the expiry) run only once the inbox has caught up on its current
 * open, so a deadline that passed while the app was away acts on what the
 * payers answered meanwhile; an acceptance whose deadline passed by then is
 * canceled without bank details.
 */
export const useProxyPaymentOffers = ({
  networkEnabled,
  ...params
}: UseProxyPaymentOffersParams) => {
  const inboxCaughtUp = useAtomValue(wrapInboxCaughtUpAtom);
  return useBankPaymentOffers({
    ...params,
    active: networkEnabled && inboxCaughtUp,
    leaveDueOffersToExpiry: true,
  });
};
