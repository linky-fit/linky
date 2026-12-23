import type { OnchainTransferId } from "@linky-fit/linksync";
import { Effect } from "effect";
import React from "react";
import { reportAppLog } from "../../inspector/appLog";
import type { TransactionItem } from "../../lib/transactionHistory";
import { runWrite, type WriteOutcome } from "../../lib/storeWrite";
import {
  useOnchainTransfersRepository,
  useTransactionsRepository,
  useWalletRepository,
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
  "id" | "hiddenLabelIds" | "labelOperationId"
>;

/** Writes a transaction's label where it is held. Removing it clears the ones it hides too, or they would come back. */
const useWriteLabel = () => {
  const transactions = useTransactionsRepository();
  const { labelOperation } = useWalletRepository();
  return React.useCallback(
    (
      { id, hiddenLabelIds, labelOperationId }: LabelledTransaction,
      label: string | null,
    ) =>
      Effect.gen(function* () {
        for (const hidden of label === null ? hiddenLabelIds : [])
          yield* transactions.update(hidden, { label });
        yield* labelOperationId === null
          ? transactions.update(id, { label })
          : labelOperation(labelOperationId, label);
      }),
    [labelOperation, transactions],
  );
};

/** Stores the user's label on a transaction; null removes it. */
export const useSaveTransactionLabel = () => {
  const writeLabel = useWriteLabel();
  return React.useCallback(
    (item: LabelledTransaction, label: string | null) =>
      saveLabel(writeLabel(item, label), { transaction: item.id }, label),
    [writeLabel],
  );
};

/** Stores the user's label on an on-chain transfer; null removes it, also from its `ecash`. */
export const useSaveOnchainTransferLabel = () => {
  const transfers = useOnchainTransfersRepository();
  const writeLabel = useWriteLabel();
  return React.useCallback(
    (
      id: OnchainTransferId,
      ecash: LabelledTransaction | undefined,
      label: string | null,
    ) =>
      saveLabel(
        Effect.andThen(
          label === null && ecash ? writeLabel(ecash, null) : Effect.void,
          transfers.update(id, { label }),
        ),
        { onchainTransfer: id },
        label,
      ),
    [transfers, writeLabel],
  );
};
