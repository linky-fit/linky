import { useAtomValue } from "@linky-fit/linkstr-react";
import type { OnchainTransferView } from "../../lib/onchainTransfers";
import { isFeatureEnabled } from "../../platform/features";
import { onchainTransfersAtom } from "../../state/wallet/onchainTransfers";

/** Whether to offer new transfers. Existing transfers stay visible on every install. */
export const useOnchainTransfersShown = (): boolean =>
  useAtomValue(onchainTransfersAtom, (transfers) => transfers !== null) &&
  isFeatureEnabled("onchainTransfers");

const NO_ONCHAIN_TRANSFERS: readonly OnchainTransferView[] = [];

/** The user's transfers with the on-chain operator, with the phase each is in. */
export const useOnchainTransfers = (): readonly OnchainTransferView[] =>
  useAtomValue(onchainTransfersAtom) ?? NO_ONCHAIN_TRANSFERS;
