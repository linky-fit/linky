import type { OnchainTransferId } from "@linky-fit/linksync";
import { Atom } from "effect/reactivity";
import type { OnchainTransferView } from "../../lib/onchainTransfers";

/**
 * The user's on-chain transfers while the feature shows, which needs a
 * configured on-chain operator; null while hidden.
 */
export const onchainTransfersAtom = Atom.keepAlive(
  Atom.make<readonly OnchainTransferView[] | null>(null),
);

/** A typed or pasted payout address and amount for an on-chain send; it never goes into a path. */
export interface OnchainSendPrefill {
  readonly payoutAddress: string;
  readonly amount: number | null;
}

/** What the on-chain send screen opens with; null opens it empty. */
export const onchainSendPrefillAtom = Atom.keepAlive(
  Atom.make<OnchainSendPrefill | null>(null),
);

/** The on-chain sends paid in this run of the app, before the payment history shows them paid. */
export const paidOnchainSendIdsAtom = Atom.keepAlive(
  Atom.make<readonly OnchainTransferId[]>([]),
);
