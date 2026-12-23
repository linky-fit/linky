import {
  PaymentFailed,
  type MeltResumeResult,
  type MintUrl,
  type OperationId,
  type PaymentPreimage,
  type QuoteId,
  type StoredOperation,
} from "@linky-fit/linkshu";
import {
  transactionIdForOperation,
  type TransactionPatch,
  type TransactionRecord,
} from "@linky-fit/linksync";
import { Option, Schema } from "effect";
import { getInspectorEmissionEnabled } from "../inspector/inspector";
import { reportInspectorRows } from "../inspector/inspector";
import { describeTaggedCashuError } from "./cashuStoredError";
import {
  paidMeltFee,
  parseJsonValue,
  readJsonRecord,
} from "./transactionHistory";

/**
 * A Lightning payment linkshu could not settle is logged as a `pending`
 * transaction whose details carry the melt quote id. When the melt settles,
 * here or on another device, these helpers turn it into the row update and
 * the inspector fact that closes the loop.
 */

/** The column patch for the pending transaction: `status` is `ok` or `error`. */
export interface MeltTransactionPatch extends TransactionPatch {
  readonly status: "ok" | "error";
}

const decodeMeltDetails = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ meltQuoteId: Schema.optional(Schema.String) }),
  ),
);

export const readMeltQuoteIdFromDetailsJson = (
  detailsJson: string | null,
): string | null => {
  if (detailsJson === null) return null;
  const decoded = decodeMeltDetails(detailsJson);
  const quoteId = Option.isSome(decoded) ? decoded.value.meltQuoteId : null;
  return quoteId ? quoteId : null;
};

const failedPatch = (mint: MintUrl, quoteId: QuoteId): MeltTransactionPatch => {
  const failure = new PaymentFailed({ mint, quoteId, detail: null });
  return {
    status: "error",
    error: describeTaggedCashuError(failure) ?? failure._tag,
  };
};

/** A zero fee is left out: the transaction schema rejects it. */
const paidPatch = (
  amount: TransactionPatch["amount"],
  fee: number | null,
): MeltTransactionPatch => ({
  status: "ok",
  amount,
  ...(fee ? { fee } : {}),
});

/** The history update a settled resume result implies; null while unsettled. */
export const meltTransactionPatch = (
  result: MeltResumeResult,
): MeltTransactionPatch | null => {
  if (result.status === "paid" && result.receipt !== null) {
    const { feePaid, paidAmount, swapFee } = result.receipt;
    return paidPatch(paidAmount, feePaid + swapFee);
  }
  if (result.status === "unpaid") {
    return failedPatch(result.mint, result.quoteId);
  }
  return null;
};

/** A settled melt and the update its pending transaction gets. */
export interface SettledMelt {
  readonly operationId: OperationId;
  readonly mint: MintUrl;
  readonly quoteId: QuoteId;
  readonly patch: MeltTransactionPatch;
  readonly preimage: PaymentPreimage | null;
}

export const settledMeltOfResult = (
  result: MeltResumeResult,
): SettledMelt | null => {
  const patch = meltTransactionPatch(result);
  const { operationId, mint, quoteId } = result;
  const preimage = result.receipt?.preimage ?? null;
  return patch === null
    ? null
    : { operationId, mint, quoteId, patch, preimage };
};

/**
 * A melt operation already closed, here or on another device. It knows no
 * preimage: the receipt that does went to whoever settled it.
 */
export const settledMeltOfOperation = (
  operation: StoredOperation,
): SettledMelt | null => {
  const { kind, status, mint, quoteId } = operation;
  if (kind !== "melt" || status === "pending" || quoteId === null) return null;
  return {
    operationId: operation.id,
    mint,
    quoteId,
    patch:
      status === "paid"
        ? paidPatch(operation.amount, paidMeltFee(operation))
        : failedPatch(mint, quoteId),
    preimage: null,
  };
};

/** The update of one pending row, its stored details kept. */
export const settledRowPatch = (
  row: Pick<TransactionRecord, "detailsJson">,
  { patch, preimage }: SettledMelt,
): MeltTransactionPatch => {
  const details = readJsonRecord(parseJsonValue(row.detailsJson));
  return preimage === null || details === null
    ? patch
    : {
        ...patch,
        detailsJson: JSON.stringify({
          ...details,
          lightningPreimage: preimage,
        }),
      };
};

/**
 * A row without details is still syncing: an update could move it to a newer
 * shard, and its details would then arrive on the copy left behind.
 */
export const isPendingTransactionOf = (
  row: TransactionRecord,
  melt: Pick<SettledMelt, "operationId" | "mint" | "quoteId">,
): boolean =>
  row.status === "pending" &&
  row.detailsJson !== null &&
  (row.id === transactionIdForOperation(melt.operationId) ||
    (row.mint === melt.mint &&
      readMeltQuoteIdFromDetailsJson(row.detailsJson) === melt.quoteId));

export const reportMeltHistoryResolved = (args: {
  quoteId: string;
  status: MeltTransactionPatch["status"];
  transactionId: string;
}): void => {
  if (!getInspectorEmissionEnabled()) return;
  reportInspectorRows([
    {
      at: Date.now(),
      channel: "cashu",
      tag: "melt.historyResolved",
      summary: `pending payment history entry → ${args.status}`,
      links: { quote: args.quoteId, transaction: args.transactionId },
      payload: args,
    },
  ]);
};
