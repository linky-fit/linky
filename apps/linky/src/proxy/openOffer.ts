import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { useIsFocused } from "expo-router";
import { Atom } from "effect/reactivity";
import { useEffect, useMemo } from "react";
import { useOpenChatId } from "../chat/openChat";
import { openOnchainTransferIdAtom } from "../wallet/onchain/openTransfer";

/** The proxy payment offer whose screen is focused; null when none is. */
const openOfferIdAtom = Atom.keepAlive(Atom.make<string | null>(null));

/** Marks `offerId` as the offer on screen while its screen is focused. */
export const useObserveOpenOffer = (offerId: string): void => {
  const focused = useIsFocused();
  const setOpenOffer = useAtomSet(openOfferIdAtom);
  useEffect(() => {
    if (!focused) return;
    setOpenOffer(offerId);
    return () =>
      setOpenOffer((current) => (current === offerId ? null : current));
  }, [focused, offerId, setOpenOffer]);
};

/** The screen whose own news the inbox shows no toast for: the focused offer or on-chain transfer, else the focused conversation. */
export const useInboxToastRoute = () => {
  const openOfferId = useAtomValue(openOfferIdAtom);
  const openTransferId = useAtomValue(openOnchainTransferIdAtom);
  const openChatId = useOpenChatId();
  return useMemo(
    () =>
      openOfferId !== null
        ? { kind: "bankPaymentOffer", offerId: openOfferId }
        : openTransferId !== null
          ? { kind: "onchainTransfer", id: openTransferId }
          : openChatId !== null
            ? { kind: "chat", id: openChatId }
            : { kind: "none" },
    [openChatId, openOfferId, openTransferId],
  );
};
