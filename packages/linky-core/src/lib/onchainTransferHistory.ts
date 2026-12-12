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

export const historyEntryTime = (e: HistoryEntry): number =>
  e.kind === "transaction" ? e.item.createdAtSec : e.transfer.createdAtSec;

export const withOnchainTransfers = (
  transactions: readonly TransactionItem[],
  transfers: readonly OnchainTransferView[],
): readonly HistoryEntry[] => {
  const ids = new Set<string>(transfers.map(({ id }) => id));
  return [
    ...transactions
      .filter(
        (item) =>
          item.status !== "ok" ||
          !ids.has(readRequestIdFromDetails(item.details) ?? ""),
      )
      .map((item) => ({ kind: "transaction" as const, item })),
    ...transfers
      .filter((t) => isFinishedOnchainTransferPhase(t.phase))
      .map((transfer) => ({ kind: "onchainTransfer" as const, transfer })),
  ].sort((a, b) => historyEntryTime(b) - historyEntryTime(a));
};
