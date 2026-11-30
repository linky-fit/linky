import type { OnchainTransferId } from "@linky-fit/linksync";
import { useAtomSet } from "@linky-fit/linkstr-react";
import { Atom } from "effect/reactivity";
import { useIsFocused } from "expo-router";
import { useEffect } from "react";

/** The on-chain transfer whose screen is focused; null when none is. */
export const openOnchainTransferIdAtom = Atom.keepAlive(
  Atom.make<OnchainTransferId | null>(null),
);

/** Marks `id` as the transfer on screen while its screen is focused. */
export const useObserveOpenTransfer = (id: OnchainTransferId | null): void => {
  const focused = useIsFocused();
  const setOpen = useAtomSet(openOnchainTransferIdAtom);
  useEffect(() => {
    if (!focused || id === null) return;
    setOpen(id);
    return () => setOpen((current) => (current === id ? null : current));
  }, [focused, id, setOpen]);
};
