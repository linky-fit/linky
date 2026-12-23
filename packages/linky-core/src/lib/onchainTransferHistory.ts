import {
  isFinishedOnchainTransferPhase,
  type OnchainTransferView,
} from "./onchainTransfers";
import {
  readJsonRecord,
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
 * A send's payment that has no row names no transfer: the first one made
 * after the request that covers its amount, as a request is paid right away.
 * A label may have stored its row since.
 */
const missingSendEcash = (
  { createdAtSec, direction, sendAmount }: OnchainTransferView,
  transactions: readonly TransactionItem[],
  taken: ReadonlySet<TransactionItem>,
): TransactionItem | undefined =>
  direction === "send"
    ? transactions.findLast(
        (item) =>
          readJsonRecord(item.details)?.fromOperation === true &&
          !taken.has(item) &&
          item.method === "cashu_emit" &&
          item.createdAtSec >= createdAtSec &&
          (item.amount ?? 0) >= sendAmount,
      )
    : undefined;

/**
 * The transaction a completed transfer's row stands for: the first settled one
 * in its direction naming the transfer's id as its NUT-18 request id, which is
 * its ecash paid to or received from the on-chain operator. A payment in
 * `taken` belongs to an earlier transfer.
 */
export const onchainTransferEcash = (
  transfer: OnchainTransferView,
  transactions: readonly TransactionItem[],
  taken: ReadonlySet<TransactionItem> = new Set(),
): TransactionItem | undefined =>
  transfer.phase === "completed"
    ? (transactions.findLast(
        (item) =>
          item.status === "ok" &&
          item.hiddenReason === null &&
          item.direction === (transfer.direction === "send" ? "out" : "in") &&
          readRequestIdFromDetails(item.details) === transfer.id,
      ) ?? missingSendEcash(transfer, transactions, taken))
    : undefined;

/**
 * The payment history with the user's finished on-chain transfers among the
 * transactions at their time, newest first; the unfinished ones are listed
 * apart. A transfer takes the place of its ecash, whose label it shows when it
 * has none. Any other transaction naming a transfer stays visible.
 */
export const withOnchainTransfers = (
  transactions: readonly TransactionItem[],
  transfers: readonly OnchainTransferView[],
): readonly HistoryEntry[] => {
  const replaced = new Set<TransactionItem>();
  const entries: HistoryEntry[] = [];
  for (const transfer of [...transfers].sort(
    (a, b) => a.createdAtSec - b.createdAtSec,
  )) {
    if (!isFinishedOnchainTransferPhase(transfer.phase)) continue;
    const ecash = onchainTransferEcash(transfer, transactions, replaced);
    if (ecash) replaced.add(ecash);
    entries.push({
      kind: "onchainTransfer",
      transfer: { ...transfer, label: transfer.label ?? ecash?.label ?? null },
    });
  }
  for (const item of transactions)
    if (item.hiddenReason === null && !replaced.has(item))
      entries.push({ kind: "transaction", item });
  // Stable, so transactions of one second keep their order.
  entries.sort((a, b) => historyEntryTime(b) - historyEntryTime(a));
  return entries;
};
