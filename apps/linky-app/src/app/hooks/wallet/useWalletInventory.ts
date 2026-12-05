import { useWalletBalance as useCoreWalletBalance } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { MAIN_MINT_URL } from "../../../utils/mint";

export {
  useCashuTokenMessageInfo,
  useOperationProofs,
  usePendingSendsSpentProofs,
  useWalletInventory,
} from "@linky-fit/linky-core/react/wallet/useWalletInventory";

/** What the wallet can spend, with the build's mint standing in for an unchosen default. */
export const useWalletBalance = () => useCoreWalletBalance(MAIN_MINT_URL);
