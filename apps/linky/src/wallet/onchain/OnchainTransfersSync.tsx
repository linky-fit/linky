import { useAtomValue } from "@linky-fit/linkstr-react";
import { useOnchainTransfersSync } from "@linky-fit/linky-core/react/wallet/useOnchainTransferCommands";
import { platformAtom } from "@linky-fit/linky-core/state/platform";

/**
 * Derives the user's on-chain transfers and their phases from the stored rows
 * and the payment history while the build knows an on-chain operator. It
 * reads only local state, so it runs offline too, as in the Vite app.
 */
export function OnchainTransfersSync() {
  useOnchainTransfersSync(useAtomValue(platformAtom).config.onchainOperator);
  return null;
}
