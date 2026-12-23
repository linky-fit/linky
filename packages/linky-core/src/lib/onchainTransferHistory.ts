import {
  isFinishedOnchainTransferPhase,
  type OnchainTransferView,
} from "./onchainTransfers";
import {
  readRequestIdFromDetails,
  type TransactionItem,
} from "./transactionHistory";

export type HistoryEntry =
  | { readonly kind: "transaction"; readonly item: TransactionItem }
  | {
      readonly kind: "onchainTransfer";
      readonly transfer: OnchainTransferView;
    };

export const historyEntryTime = (entry: HistoryEntry): number =>
  entry.kind === "transaction"
    ? entry.item.createdAtSec
    : entry.transfer.createdAtSec;

/**
 * The payment history with the user's finished on-chain transfers among the
 * transactions at their time, newest first; the unfinished ones are listed
 * apart. The row of a completed transfer stands for its ecash, the first
 * settled transaction in its direction that names the transfer's id as its
 * NUT-18 request id. Any other transaction naming it stays visible.
 */
export const withOnchainTransfers = (
  transactions: readonly TransactionItem[],
  transfers: readonly OnchainTransferView[],
): readonly HistoryEntry[] => {
  const transferEcash = new Set(
    transfers.map(({ id, direction, phase }) =>
      phase === "completed"
        ? transactions.findLast(
            (item) =>
              item.status === "ok" &&
              item.direction === (direction === "send" ? "out" : "in") &&
              readRequestIdFromDetails(item.details) === id,
          )
        : undefined,
    ),
  );
  const entries: HistoryEntry[] = [
    ...transactions
      .filter((item) => !transferEcash.has(item))
      .map((item) => ({ kind: "transaction" as const, item })),
    ...transfers
      .filter((transfer) => isFinishedOnchainTransferPhase(transfer.phase))
      .map((transfer) => ({ kind: "onchainTransfer" as const, transfer })),
  ];
  // Stable, so transactions of one second keep their order.
  entries.sort((a, b) => historyEntryTime(b) - historyEntryTime(a));
  return entries;
};
