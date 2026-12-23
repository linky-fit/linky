import type { OnchainTransferId, TransactionId } from "@linky-fit/linksync";
import type { Effect } from "effect";
import React from "react";
import { reportAppLog } from "../../inspector/appLog";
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

/** Stores the user's label on a transaction; null removes it. */
export const useSaveTransactionLabel = () => {
  const transactions = useTransactionsRepository();
  return React.useCallback(
    (id: TransactionId, label: string | null) =>
      saveLabel(transactions.update(id, { label }), { transaction: id }, label),
    [transactions],
  );
};

/** Stores the user's label on an on-chain transfer; null removes it. */
export const useSaveOnchainTransferLabel = () => {
  const transfers = useOnchainTransfersRepository();
  return React.useCallback(
    (id: OnchainTransferId, label: string | null) =>
      saveLabel(
        transfers.update(id, { label }),
        { onchainTransfer: id },
        label,
      ),
    [transfers],
  );
};
