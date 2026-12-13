import { useAtomValue } from "@linky-fit/linkstr-react";
import type { OnchainTransferView } from "../../lib/onchainTransfers";
import { onchainTransfersAtom } from "../../state/wallet/onchainTransfers";
const EMPTY: readonly OnchainTransferView[] = [];
export const useOnchainTransfersShown = () =>
  useAtomValue(onchainTransfersAtom, (t) => t !== null);
export const useOnchainTransfers = () =>
  useAtomValue(onchainTransfersAtom) ?? EMPTY;
