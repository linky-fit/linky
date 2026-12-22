import type { OnchainTransferId } from "@linky-fit/linksync";
import { Atom } from "effect/reactivity";
import type { OnchainTransferView } from "../../lib/onchainTransfers";

/** Existing transfers on every install, null until sync starts with a configured operator. */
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
