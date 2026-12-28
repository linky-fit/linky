import type { OperationId, TokenTransfer } from "@linky-fit/linkshu";
import React from "react";
import { isInterruptedReceive } from "../../lib/cashuTransfers";
import type { useSaveCashuFromText } from "./useSaveCashuFromText";

/** The wallet retries unfinished transfers even when chat already resolved their messages. */
export const useInterruptedReceiveRecovery = (
  transfers: readonly TokenTransfer[],
  saveCashuFromText: ReturnType<typeof useSaveCashuFromText>,
): (() => Promise<void>) | null => {
  // A spent token without matching outputs leaves the interrupted row unchanged.
  const [spent, setSpent] = React.useState<ReadonlySet<OperationId>>(new Set());
  const interrupted = React.useMemo(
    () =>
      transfers.filter(
        (transfer) => isInterruptedReceive(transfer) && !spent.has(transfer.id),
      ),
    [transfers, spent],
  );
  if (!interrupted.length) return null;
  return async () => {
    for (const { id, tokenText } of interrupted) {
      await saveCashuFromText(tokenText, {
        automatic: true,
        background: true,
        onSpent: () => setSpent((ids) => new Set(ids).add(id)),
      });
    }
  };
};
