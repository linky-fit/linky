import { useAtomValue } from "@linky-fit/linkstr-react";
import { useOnchainTransferCommands } from "@linky-fit/linky-core/react/wallet/useOnchainTransferCommands";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { useMemo } from "react";
import { useNavigate } from "../../navigation/navigate";

/** The on-chain transfer commands of a screen: a requested transfer replaces the screen that asked for it, and a send paid in this run is never paid again. */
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
