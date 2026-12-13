import * as LR from "@linky-fit/linkstr-react";
import * as RMsg from "@linky-fit/linky-core/react/messages";
import { Atom } from "effect/reactivity";
import * as React from "react";
import { useOpenChatId } from "../chat/openChat";
import * as H from "../wallet/hooks";

export const openOfferIdAtom = Atom.keepAlive(Atom.make<string | null>(null));

export const useInboxToastRoute = () => {
  const offerId = LR.useAtomValue(openOfferIdAtom);
  const transferId = LR.useAtomValue(H.openOnchainTransferIdAtom);
  const chatId = useOpenChatId();
  return React.useMemo(
    () =>
      offerId !== null
        ? { kind: "bankPaymentOffer", offerId }
        : transferId !== null
          ? { kind: "onchainTransfer", id: transferId }
          : chatId !== null
            ? { kind: "chat", id: chatId }
            : { kind: "none" },
    [chatId, offerId, transferId],
  );
};

export const useProxyPaymentOffers = ({
  networkEnabled,
  ...p
}: Omit<
  Parameters<typeof RMsg.useBankPaymentOffers>[0],
  "active" | "leaveDueOffersToExpiry"
> & {
  readonly networkEnabled: boolean;
}) => {
  const caughtUp = LR.useAtomValue(LR.wrapInboxCaughtUpAtom);
  return RMsg.useBankPaymentOffers({
    ...p,
    active: networkEnabled && caughtUp,
    leaveDueOffersToExpiry: true,
  });
};
