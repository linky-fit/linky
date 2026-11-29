import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  useWalletTokens as useCoreWalletTokens,
  type WalletTokensNavigation,
} from "@linky-fit/linky-core/react/wallet/useWalletTokens";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { useMemo } from "react";
import {
  openTab,
  useNavigate,
  useTabsAtBottom,
} from "../../navigation/navigate";

/** The token commands with the screens they lead to: a token issued opens in place of the form, a token deleted leaves for the wallet. */
export const useWalletTokens = () => {
  const { config } = useAtomValue(platformAtom);
  const { replace } = useNavigate();
  const tabsAtBottom = useTabsAtBottom();
  const navigation = useMemo<WalletTokensNavigation>(
    () => ({
      leaveToWallet: () => openTab("wallet", tabsAtBottom),
      openToken: (id) =>
        replace(
          id === null ? { kind: "cashuTokens" } : { kind: "cashuToken", id },
        ),
      openContacts: () => openTab("contacts", tabsAtBottom),
    }),
    [replace, tabsAtBottom],
  );
  return useCoreWalletTokens(navigation, config.mainMintUrl);
};
