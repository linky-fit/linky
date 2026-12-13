import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { useIsFocused } from "expo-router";
import { Atom } from "effect/reactivity";
import { useEffect, useMemo, useState } from "react";
import { useOpenChatId } from "../chat/openChat";
import { openOnchainTransferIdAtom } from "../wallet/onchain/openTransfer";

const openOfferIdAtom = Atom.keepAlive(Atom.make<string | null>(null));
const nowSecNow = () => Math.floor(Date.now() / 1_000);

/** Epoch seconds ticking every second while `ticking`. */
export const useNowSec = (ticking: boolean): number => {
  const [sec, setSec] = useState(nowSecNow);
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setSec(nowSecNow()), 1_000);
    return () => clearInterval(id);
  }, [ticking]);
  return sec;
};

/** Marks `offerId` as the offer on screen while focused. */
export const useObserveOpenOffer = (offerId: string): void => {
  const focused = useIsFocused();
  const setOpen = useAtomSet(openOfferIdAtom);
  useEffect(() => {
    if (!focused) return;
    setOpen(offerId);
    return () => setOpen((c) => (c === offerId ? null : c));
  }, [focused, offerId, setOpen]);
};

/** Screen whose own news the inbox suppresses toasts for. */
export const useInboxToastRoute = () => {
  const offerId = useAtomValue(openOfferIdAtom);
  const transferId = useAtomValue(openOnchainTransferIdAtom);
  const chatId = useOpenChatId();
  return useMemo(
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
