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
 * apart. The row of a completed transfer stands for its ecash, one settled
 * transaction naming the transfer's id as its NUT-18 request id. Any other
 * transaction naming it stays visible.
 */
export const withOnchainTransfers = (
  transactions: readonly TransactionItem[],
  transfers: readonly OnchainTransferView[],
): readonly HistoryEntry[] => {
  const awaitingEcash = new Set<string>(
    transfers.flatMap(({ id, phase }) => (phase === "completed" ? [id] : [])),
  );
  const entries: HistoryEntry[] = [
    ...transactions
      .filter(
        (item) =>
          item.status !== "ok" ||
          // True for the first transaction of each transfer only.
          !awaitingEcash.delete(readRequestIdFromDetails(item.details) ?? ""),
      )
      .map((item) => ({ kind: "transaction" as const, item })),
    ...transfers
      .filter((transfer) => isFinishedOnchainTransferPhase(transfer.phase))
      .map((transfer) => ({ kind: "onchainTransfer" as const, transfer })),
  ];
  // Stable, so transactions of one second keep their order.
  entries.sort((a, b) => historyEntryTime(b) - historyEntryTime(a));
  return entries;
};
