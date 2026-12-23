import type { OnchainTransferId, TransactionId } from "@linky-fit/linksync";
import { Effect } from "effect";
import React from "react";
import { reportAppLog } from "../../inspector/appLog";
import type { TransactionItem } from "../../lib/transactionHistory";
import { runWrite, type WriteOutcome } from "../../lib/storeWrite";
import {
  useOnchainTransfersRepository,
  useTransactionsRepository,
} from "../useLinksync";

const saveLabel = async (
  write: Effect.Effect<void, unknown>,
  links: Record<string, string>,
  label: string | null,
): Promise<WriteOutcome> => {
  const outcome = await runWrite(write);
  if (outcome.ok) {
    const action = label === null ? "removed" : "set";
    reportAppLog({
      tag: "history.labelSaved",
      summary: `Payment label ${action}`,
      links,
      payload: { action },
    });
  }
  return outcome;
};

type LabelledTransaction = Pick<
  TransactionItem,
  "id" | "hiddenLabelIds" | "missingRow"
>;

/** Clears the labels a row shows for the hidden ones, or a removed label would come back from them. */
const clearLabels = (
  transactions: ReturnType<typeof useTransactionsRepository>,
  ids: readonly TransactionId[],
) => Effect.forEach(ids, (id) => transactions.update(id, { label: null }));

/** Stores the user's label on a transaction, with the row it lacks; null removes it. */
export const useSaveTransactionLabel = () => {
  const transactions = useTransactionsRepository();
  return React.useCallback(
    (
      { id, hiddenLabelIds, missingRow }: LabelledTransaction,
      label: string | null,
    ) =>
      saveLabel(
        Effect.gen(function* () {
          yield* clearLabels(
            transactions,
            label === null ? hiddenLabelIds : [],
          );
          if (missingRow) yield* transactions.insertIfAbsent(missingRow);
          yield* transactions.update(id, { label });
        }),
        { transaction: id },
        label,
      ),
    [transactions],
  );
};

/** Stores the user's label on an on-chain transfer; null removes it, also from its `ecash`. */
export const useSaveOnchainTransferLabel = () => {
  const transfers = useOnchainTransfersRepository();
  const transactions = useTransactionsRepository();
  return React.useCallback(
    (
      id: OnchainTransferId,
      ecash: LabelledTransaction | undefined,
      label: string | null,
    ) =>
      saveLabel(
        Effect.andThen(
          clearLabels(
            transactions,
            label === null && ecash && !ecash.missingRow
              ? [ecash.id, ...ecash.hiddenLabelIds]
              : [],
          ),
          transfers.update(id, { label }),
        ),
        { onchainTransfer: id },
        label,
      ),
    [transactions, transfers],
  );
};
