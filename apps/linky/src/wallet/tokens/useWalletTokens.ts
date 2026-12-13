import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  useWalletTokens as useCoreWalletTokens,
  type WalletTokensNavigation,
} from "@linky-fit/linky-core/react/wallet/useWalletTokens";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  sessionAtom,
  sessionSecrets,
} from "@linky-fit/linky-core/state/session/session";
import { useMemo } from "react";
import {
  openTab,
  useNavigate,
  useTabsAtBottom,
} from "../../navigation/navigate";

export const useCanRestoreTokens = (): boolean =>
  (sessionSecrets(useAtomValue(sessionAtom))?.slip39Seed ?? "").trim() !== "";

export const useWalletTokens = () => {
  const { mainMintUrl } = useAtomValue(platformAtom).config;
  const { replace } = useNavigate();
  const tabsAtBottom = useTabsAtBottom();
  const nav = useMemo<WalletTokensNavigation>(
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
  return useCoreWalletTokens(nav, mainMintUrl);
};
