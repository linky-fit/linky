import { useAtomValue } from "@linky-fit/linkstr-react";
import type { OnchainTransferView } from "../../lib/onchainTransfers";
import { onchainTransfersAtom } from "../../state/wallet/onchainTransfers";

/** Whether on-chain transfers show: an on-chain operator is configured. */
export const useOnchainTransfersShown = (): boolean =>
  useAtomValue(onchainTransfersAtom, (transfers) => transfers !== null);

const NO_ONCHAIN_TRANSFERS: readonly OnchainTransferView[] = [];

/** The user's transfers with the on-chain operator, with the phase each is in; none while the feature is hidden. */
export const useOnchainTransfers = (): readonly OnchainTransferView[] =>
  useAtomValue(onchainTransfersAtom) ?? NO_ONCHAIN_TRANSFERS;
