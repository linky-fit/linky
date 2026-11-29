import {
  useTokenContactSend as useCoreTokenContactSend,
  useTokenRecovery as useCoreTokenRecovery,
  useWalletTokens as useCoreWalletTokens,
  type UseTokenRecoveryParams,
  type WalletTokensNavigation,
} from "@linky-fit/linky-core/react/wallet/useWalletTokens";
import { navigateTo } from "../../../hooks/useRouting";
import { MAIN_MINT_URL } from "../../../utils/mint";

export {
  useInspectCashuProofStates,
  useIssuedTokenClaimWatch,
} from "@linky-fit/linky-core/react/wallet/useWalletTokens";

const navigation: WalletTokensNavigation = {
  leaveToWallet: () => navigateTo({ route: "wallet" }),
  openToken: (id) =>
    navigateTo(
      id === null ? { route: "cashuTokens" } : { route: "cashuToken", id },
    ),
  openContacts: () => navigateTo({ route: "contacts" }),
};

const openChat = (contactId: string) =>
  navigateTo({ route: "chat", id: contactId });

/** `useWalletTokens` over the hash routes and the build's mint. */
export const useWalletTokens = () =>
  useCoreWalletTokens(navigation, MAIN_MINT_URL);

/** `useTokenRecovery` on the build's mint. */
export const useTokenRecovery = (
  params: Omit<UseTokenRecoveryParams, "mainMintUrl">,
) => useCoreTokenRecovery({ ...params, mainMintUrl: MAIN_MINT_URL });

/** `useTokenContactSend` opening the chat over the hash routes. */
export const useTokenContactSend = () => useCoreTokenContactSend(openChat);
