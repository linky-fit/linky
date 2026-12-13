import type * as LS from "@linky-fit/linksync";
import type { AppMessageReceived, Pubkey } from "@linky-fit/linkstr";
import type { OnchainTransferUpdate } from "@linky-fit/onchain-transfer";
import { Effect } from "effect";
import { reportAppLog } from "../inspector/appLog";
import { operatorTransferUpdate } from "./onchainOperator";
import * as OT from "./onchainTransfers";
import { FOR_NOW, NO_WRITE, runWrite, type WriteOutcome } from "./storeWrite";
export const applyOnchainTransferAppMessage = (
  ev: AppMessageReceived,
  p: {
    readonly operator: Pubkey | null;
    readonly transfers: LS.OnchainTransfersRepository;
    readonly onUpdated?: (
      u: OnchainTransferUpdate,
      r: LS.OnchainTransferStoredRow,
    ) => void;
  },
): Promise<WriteOutcome> => {
  const u = operatorTransferUpdate(ev, p.operator);
  if (p.operator === null || u === null) return NO_WRITE;
  const op = p.operator;
  let pend = false;
  return runWrite(
    Effect.flatMap(p.transfers.byId(u.transferId), (row) => {
      const patch = row && OT.onchainTransferUpdatePatch(row, op, u);
      pend =
        row === null ||
        (patch !== null && !OT.hasSyncedOnchainTransferSides(row));
      if (!row || !patch || pend) return Effect.void;
      return p.transfers.update(u.transferId, patch).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            reportAppLog({
              tag: "onchainTransfer.updateReceived",
              summary: `On-chain operator moved the transfer to ${u.status} (revision ${u.revision})`,
              links: {
                onchainTransfer: u.transferId,
                paymentRequest: u.transferId,
                rumor: ev.messageId,
              },
              payload: {
                status: u.status,
                revision: u.revision,
                fee: u.fee,
                sendAmount: u.sendAmount,
                txid: u.txid ?? null,
                confirmations: u.confirmations ?? null,
                receivedAmount: u.receivedAmount ?? null,
                refundTxid: u.refundTxid ?? null,
                reason: u.reason ?? null,
              },
            });
            p.onUpdated?.(u, row);
          }),
        ),
      );
    }),
  ).then((o) => (o.ok && pend ? FOR_NOW : o));
};
