import type { OnchainTransferId } from "@linky-fit/linksync";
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
 * The transactions the completed transfers' rows stand for, by transfer id: the
 * first settled one in the transfer's direction naming its id as the NUT-18
 * request id, which is its ecash paid to or received from the on-chain
 * operator. A send's payment made up from its operation names no transfer, so
 * it is the first one after the request that covers its amount and that no
 * earlier send took.
 */
export const onchainTransferEcash = (
  transfers: readonly OnchainTransferView[],
  transactions: readonly TransactionItem[],
): ReadonlyMap<OnchainTransferId, TransactionItem> => {
  const byRequest = new Map<string, TransactionItem>();
  const unnamedSends: TransactionItem[] = [];
  for (const item of [...transactions].reverse()) {
    if (item.status !== "ok" || item.hiddenReason !== null || item.isReturned)
      continue;
    const requestId = readRequestIdFromDetails(item.details);
    const key = `${item.direction}:${requestId}`;
    if (requestId !== null) {
      if (!byRequest.has(key)) byRequest.set(key, item);
    } else if (
      item.method === "cashu_emit" &&
      readJsonRecord(item.details)?.fromOperation === true
    )
      unnamedSends.push(item);
  }
  const taken = new Set<TransactionItem>();
  const ecash = new Map<OnchainTransferId, TransactionItem>();
  const completed = transfers
    .filter(({ phase }) => phase === "completed")
    .sort((a, b) => a.createdAtSec - b.createdAtSec);
  for (const { createdAtSec, direction, id, sendAmount } of completed) {
    const sends = direction === "send";
    const named = byRequest.get(`${sends ? "out" : "in"}:${id}`);
    const item =
      named ??
      (sends
        ? unnamedSends.find(
            (send) =>
              !taken.has(send) &&
              send.createdAtSec >= createdAtSec &&
              (send.amount ?? 0) >= sendAmount,
          )
        : undefined);
    if (!item) continue;
    taken.add(item);
    ecash.set(id, item);
  }
  return ecash;
};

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
  const ecash = onchainTransferEcash(transfers, transactions);
  const replaced = new Set(ecash.values());
  const entries: HistoryEntry[] = [];
  for (const transfer of transfers) {
    if (!isFinishedOnchainTransferPhase(transfer.phase)) continue;
    const label = transfer.label ?? ecash.get(transfer.id)?.label ?? null;
    entries.push({ kind: "onchainTransfer", transfer: { ...transfer, label } });
  }
  for (const item of transactions)
    if (item.hiddenReason === null && !replaced.has(item))
      entries.push({ kind: "transaction", item });
  // Stable, so transactions of one second keep their order.
  entries.sort((a, b) => historyEntryTime(b) - historyEntryTime(a));
  return entries;
};
