import type { OnchainTransferId } from "@linky-fit/linksync";
import type { OnchainTransferView } from "../../lib/onchainTransfers";
import { keep } from "../platform";
export const onchainTransfersAtom = keep<readonly OnchainTransferView[] | null>(
  null,
);
export interface OnchainSendPrefill {
  readonly payoutAddress: string;
  readonly amount: number | null;
}
export const onchainSendPrefillAtom = keep<OnchainSendPrefill | null>(null);
export const paidOnchainSendIdsAtom = keep<readonly OnchainTransferId[]>([]);
