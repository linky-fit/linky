import type { OnchainTransferId } from "@linky-fit/linksync";
import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { useOnchainTransferCommands } from "@linky-fit/linky-core/react/wallet/useOnchainTransferCommands";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { Atom } from "effect/reactivity";
import { useIsFocused } from "expo-router";
import { useEffect, useMemo } from "react";
import { useNavigate } from "../../navigation/navigate";

export const openOnchainTransferIdAtom = Atom.keepAlive(
  Atom.make<OnchainTransferId | null>(null),
);

export const useObserveOpenTransfer = (id: OnchainTransferId | null): void => {
  const focused = useIsFocused();
  const setOpen = useAtomSet(openOnchainTransferIdAtom);
  useEffect(() => {
    if (!focused || id === null) return;
    setOpen(id);
    return () => setOpen((cur) => (cur === id ? null : cur));
  }, [focused, id, setOpen]);
};

export const useOnchainCommands = () => {
  const { push, replace } = useNavigate();
  const { onchainOperator } = useAtomValue(platformAtom).config;
  return useOnchainTransferCommands(
    onchainOperator,
    useMemo(
      () => ({
        openChat: (id) => push({ kind: "chat", id }),
        openTransfer: (id) => replace({ kind: "onchainTransfer", id }),
        rememberPaidSends: true,
      }),
      [push, replace],
    ),
  );
};
