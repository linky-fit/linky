import * as LSH from "@linky-fit/linkshu";
import * as LS from "@linky-fit/linksync";
import { Option, Schema } from "effect";
import * as INS from "../inspector/inspector";
import { describeTaggedCashuError } from "./cashuStoredError";
interface MeltPatch extends LS.TransactionPatch {
  readonly status: "ok" | "error";
}
export interface SettledMelt {
  readonly operationId: LSH.OperationId;
  readonly mint: LSH.MintUrl;
  readonly quoteId: LSH.QuoteId;
  readonly patch: MeltPatch;
}
const decM = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ meltQuoteId: Schema.optional(Schema.String) }),
  ),
);
const quoteOf = (j: string | null): string | null =>
  (j ? Option.getOrNull(decM(j))?.meltQuoteId : null) || null;
const failPatch = (mint: LSH.MintUrl, quoteId: LSH.QuoteId): MeltPatch => {
  const f = new LSH.PaymentFailed({ mint, quoteId, detail: null });
  return { status: "error", error: describeTaggedCashuError(f) ?? f._tag };
};
export const meltTransactionPatch = (
  r: LSH.MeltResumeResult,
): MeltPatch | null => {
  if (r.status === "paid" && r.receipt !== null)
    return {
      status: "ok",
      amount: r.receipt.paidAmount,
      ...(r.receipt.feePaid > 0 ? { fee: r.receipt.feePaid } : {}),
    };
  return r.status === "unpaid" ? failPatch(r.mint, r.quoteId) : null;
};
export const settledMeltOfResult = (
  r: LSH.MeltResumeResult,
): SettledMelt | null => {
  const patch = meltTransactionPatch(r);
  return patch
    ? { operationId: r.operationId, mint: r.mint, quoteId: r.quoteId, patch }
    : null;
};
export const settledMeltOfOperation = (
  op: LSH.StoredOperation,
): SettledMelt | null => {
  if (op.kind !== "melt" || op.status === "pending" || op.quoteId === null)
    return null;
  return {
    operationId: op.id,
    mint: op.mint,
    quoteId: op.quoteId,
    patch:
      op.status === "paid"
        ? { status: "ok", amount: op.amount }
        : failPatch(op.mint, op.quoteId),
  };
};
export const isPendingTransactionOf = (
  r: LS.TransactionRecord,
  m: Omit<SettledMelt, "patch">,
): boolean =>
  r.status === "pending" &&
  (r.id === LS.transactionIdForOperation(m.operationId) ||
    (r.mint === m.mint && quoteOf(r.detailsJson) === m.quoteId));
export const reportMeltHistoryResolved = (a: {
  quoteId: string;
  status: MeltPatch["status"];
  transactionId: string;
}): void => {
  if (!INS.getInspectorEmissionEnabled()) return;
  INS.reportInspectorRows([
    {
      at: Date.now(),
      channel: "cashu",
      tag: "melt.historyResolved",
      summary: `pending payment history entry → ${a.status}`,
      links: { quote: a.quoteId, transaction: a.transactionId },
      payload: a,
    },
  ]);
};
