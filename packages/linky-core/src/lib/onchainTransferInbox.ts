import type {
  OnchainTransferStoredRow,
  OnchainTransfersRepository,
} from "@linky-fit/linksync";
import type { AppMessageReceived, Pubkey } from "@linky-fit/linkstr";
import type { OnchainTransferUpdate } from "@linky-fit/onchain-transfer";
import { Effect } from "effect";
import { reportAppLog } from "../inspector/appLog";
import { operatorTransferUpdate } from "./onchainOperator";
import {
  hasSyncedOnchainTransferSides,
  onchainTransferUpdatePatch,
} from "./onchainTransfers";
import { FOR_NOW, NO_WRITE, runWrite, type WriteOutcome } from "./storeWrite";

export const applyOnchainTransferAppMessage = (
  event: AppMessageReceived,
  {
    operator,
    transfers,
    onUpdated,
  }: {
    readonly operator: Pubkey | null;
    readonly transfers: OnchainTransfersRepository;
    readonly onUpdated?: (
      update: OnchainTransferUpdate,
      transfer: OnchainTransferStoredRow,
    ) => void;
  },
): Promise<WriteOutcome> => {
  const update = operatorTransferUpdate(event, operator);
  if (operator === null || update === null) return NO_WRITE;
  let pending = false;
  return runWrite(
    Effect.flatMap(transfers.byId(update.transferId), (row) => {
      const patch = row && onchainTransferUpdatePatch(row, operator, update);
      pending =
        row === null || (patch !== null && !hasSyncedOnchainTransferSides(row));
      if (!row || !patch || pending) return Effect.void;
      return transfers.update(update.transferId, patch).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            reportAppLog({
              tag: "onchainTransfer.updateReceived",
              summary: `On-chain operator moved the transfer to ${update.status} (revision ${update.revision})`,
              links: {
                onchainTransfer: update.transferId,
                paymentRequest: update.transferId,
                rumor: event.messageId,
              },
              payload: {
                status: update.status,
                revision: update.revision,
                fee: update.fee,
                sendAmount: update.sendAmount,
                txid: update.txid ?? null,
                confirmations: update.confirmations ?? null,
                receivedAmount: update.receivedAmount ?? null,
                refundTxid: update.refundTxid ?? null,
                reason: update.reason ?? null,
              },
            });
            onUpdated?.(update, row);
          }),
        ),
      );
    }),
  ).then((outcome) => (outcome.ok && pending ? FOR_NOW : outcome));
};
