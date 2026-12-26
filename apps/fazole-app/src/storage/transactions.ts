import { TransactionId } from "@linky-fit/domain";
import { Pubkey } from "@linky-fit/linkstr";
import {
  normalizeTransaction,
  type TransactionInsert,
  type TransactionPatch,
  type TransactionRecord,
  type TransactionsRepository,
  type TransactionStatus,
} from "@linky-fit/linksync";
import { Effect, Option, Schema } from "effect";
import {
  CzkAmount,
  PaymentMethod,
  Sats,
  VariableSymbol,
  type DirectTransfer,
  type Payment,
  type PaymentStatus,
  type Receipt,
  type Withdrawal,
  type WithdrawalKind,
  type WithdrawalStatus,
} from "../domain";

/**
 * Payments, receipts, direct transfers and withdrawals are Linky
 * `transaction` rows. The row columns carry what Linky's history shows
 * (direction, status, method, sats, fee, mint, note); `detailsJson` carries
 * the fazole fields under `app: "fazole"`.
 */

const TransactionIdString = Schema.String.pipe(
  Schema.check(Schema.makeFilter((value: string) => TransactionId.is(value))),
);

const BitcoinLegJson = Schema.Struct({
  sats: Sats,
  czkPerBtc: Schema.Finite,
  mintUrl: Schema.String,
  paymentRequest: Schema.String,
  quoteId: Schema.NullOr(Schema.String),
  invoice: Schema.NullOr(Schema.String),
});

const PaymentDetails = Schema.Struct({
  app: Schema.Literal("fazole"),
  kind: Schema.Literal("payment"),
  /** The total charged, the tip included. */
  amountCzk: CzkAmount,
  tipCzk: Schema.optionalKey(CzkAmount),
  vs: VariableSymbol,
  paidAtSec: Schema.optionalKey(Schema.Int),
  bitcoin: Schema.optionalKey(BitcoinLegJson),
  cashuReceive: Schema.optionalKey(
    Schema.Struct({ operationId: Schema.String, sats: Schema.Natural }),
  ),
  payerPubkey: Schema.optionalKey(Pubkey),
  hiddenAtSec: Schema.optionalKey(Schema.Int),
});

const ReceiptDetails = Schema.Struct({
  app: Schema.Literal("fazole"),
  kind: Schema.Literal("receipt"),
  operationId: Schema.String,
  paymentId: Schema.optionalKey(TransactionIdString),
});

const DirectTransferDetails = Schema.Struct({
  app: Schema.Literal("fazole"),
  kind: Schema.Literal("direct"),
  operationId: Schema.String,
  payerPubkey: Pubkey,
  czkPerBtc: Schema.optionalKey(Schema.Finite),
  hiddenAtSec: Schema.optionalKey(Schema.Int),
});

const WithdrawalDetails = Schema.Struct({
  app: Schema.Literal("fazole"),
  kind: Schema.Literal("withdrawal"),
  target: Schema.String,
  quoteId: Schema.optionalKey(Schema.String),
  invoice: Schema.optionalKey(Schema.String),
  operationId: Schema.optionalKey(Schema.String),
  requestId: Schema.optionalKey(Schema.String),
});

const Details = Schema.fromJsonString(
  Schema.Union([
    PaymentDetails,
    ReceiptDetails,
    DirectTransferDetails,
    WithdrawalDetails,
  ]),
);
const decodeDetails = Schema.decodeUnknownOption(Details);
const encodeDetails = (details: typeof Details.Type) =>
  Schema.encodeSync(Details)(details);

const isPaymentMethod = Schema.is(PaymentMethod);

const paymentStatusOf: Record<TransactionStatus, PaymentStatus> = {
  pending: "pending",
  ok: "paid",
  declined: "cancelled",
  error: "cancelled",
};
const rowStatusOfPayment: Record<PaymentStatus, TransactionStatus> = {
  pending: "pending",
  paid: "ok",
  cancelled: "declined",
};
const withdrawalStatusOf: Record<TransactionStatus, WithdrawalStatus> = {
  pending: "pending",
  ok: "done",
  declined: "failed",
  error: "failed",
};
const rowStatusOfWithdrawal: Record<WithdrawalStatus, TransactionStatus> = {
  pending: "pending",
  done: "ok",
  failed: "error",
};

const WITHDRAWAL_KINDS: ReadonlyArray<WithdrawalKind> = [
  "lightning_invoice",
  "lightning_address",
  "cashu_chat",
];
const withdrawalKindOf = (method: string | null): WithdrawalKind | null =>
  WITHDRAWAL_KINDS.find((kind) => kind === method) ?? null;

/** The fazole records stored in Linky's transaction rows; rows of other apps are skipped. */
export interface FazoleRecords {
  /** Newest first. */
  readonly payments: ReadonlyArray<Payment>;
  readonly receipts: ReadonlyArray<Receipt>;
  readonly directTransfers: ReadonlyArray<DirectTransfer>;
  readonly withdrawals: ReadonlyArray<Withdrawal>;
}

type FazoleRecord =
  | { readonly kind: "payment"; readonly record: Payment }
  | { readonly kind: "receipt"; readonly record: Receipt }
  | { readonly kind: "direct"; readonly record: DirectTransfer }
  | { readonly kind: "withdrawal"; readonly record: Withdrawal };

const decodeRow = (row: TransactionRecord): FazoleRecord | null => {
  const details = decodeDetails(row.detailsJson);
  if (Option.isNone(details)) return null;
  const value = details.value;
  switch (value.kind) {
    case "payment":
      return {
        kind: "payment",
        record: {
          id: row.id,
          amountCzk: value.amountCzk,
          tipCzk: value.tipCzk ?? null,
          vs: value.vs,
          status: paymentStatusOf[row.status],
          method: isPaymentMethod(row.method) ? row.method : null,
          createdAtSec: row.createdAtSec,
          paidAtSec: value.paidAtSec ?? null,
          bitcoin: value.bitcoin ?? null,
          cashuReceive: value.cashuReceive ?? null,
          payerPubkey: value.payerPubkey ?? null,
          hiddenAtSec: value.hiddenAtSec ?? null,
        },
      };
    case "receipt":
      if (row.amount === null) return null;
      return {
        kind: "receipt",
        record: {
          id: row.id,
          method: row.method === "lightning" ? "lightning" : "cashu",
          sats: row.amount,
          receivedAtSec: row.createdAtSec,
          operationId: value.operationId,
          paymentId:
            value.paymentId !== undefined && TransactionId.is(value.paymentId)
              ? value.paymentId
              : null,
        },
      };
    case "direct":
      if (row.amount === null || row.mint === null) return null;
      return {
        kind: "direct",
        record: {
          id: row.id,
          sats: row.amount,
          czkPerBtc: value.czkPerBtc ?? null,
          receivedAtSec: row.createdAtSec,
          operationId: value.operationId,
          mintUrl: row.mint,
          payerPubkey: value.payerPubkey,
          note: row.note,
          hiddenAtSec: value.hiddenAtSec ?? null,
        },
      };
    case "withdrawal": {
      const kind = withdrawalKindOf(row.method);
      if (kind === null || row.amount === null) return null;
      return {
        kind: "withdrawal",
        record: {
          id: row.id,
          kind,
          status: withdrawalStatusOf[row.status],
          target: value.target,
          amountSats: row.amount,
          feeSats: row.fee,
          createdAtSec: row.createdAtSec,
          mintUrl: row.mint ?? "",
          quoteId: value.quoteId ?? null,
          invoice: value.invoice ?? null,
          operationId: value.operationId ?? null,
          error: row.error,
          requestId: value.requestId ?? null,
        },
      };
    }
  }
};

// linksync hands out the same object for an unchanged row and a new one for a changed row.
const recordCache = new WeakMap<TransactionRecord, FazoleRecord | null>();

/** The row's fazole record; `null` for a row of another app or one that does not decode. */
const toFazoleRecord = (row: TransactionRecord): FazoleRecord | null => {
  const cached = recordCache.get(row);
  if (cached !== undefined) return cached;
  const record = decodeRow(row);
  recordCache.set(row, record);
  return record;
};

export const toFazoleRecords = (
  rows: ReadonlyArray<TransactionRecord>,
): FazoleRecords => {
  const payments: Payment[] = [];
  const receipts: Receipt[] = [];
  const directTransfers: DirectTransfer[] = [];
  const withdrawals: Withdrawal[] = [];
  for (const row of [...rows].sort((a, b) => b.createdAtSec - a.createdAtSec)) {
    const decoded = toFazoleRecord(row);
    switch (decoded?.kind) {
      case "payment":
        payments.push(decoded.record);
        break;
      case "receipt":
        receipts.push(decoded.record);
        break;
      case "direct":
        directTransfers.push(decoded.record);
        break;
      case "withdrawal":
        withdrawals.push(decoded.record);
        break;
    }
  }
  return { payments, receipts, directTransfers, withdrawals };
};

export const readFazoleRecords = (
  transactions: TransactionsRepository,
): Effect.Effect<FazoleRecords> =>
  Effect.map(transactions.all, toFazoleRecords);

/** The record `readFazoleRecords` lists under `id`, without reading the others. */
const readFazoleRecord = (
  transactions: TransactionsRepository,
  id: string,
): Effect.Effect<FazoleRecord | null> =>
  TransactionId.is(id)
    ? Effect.map(transactions.byId(id), (stored) => {
        const row = stored === null ? null : normalizeTransaction(stored);
        return row === null ? null : toFazoleRecord(row);
      })
    : Effect.succeed(null);

export const readPayment = (
  transactions: TransactionsRepository,
  id: string,
): Effect.Effect<Payment | null> =>
  Effect.map(readFazoleRecord(transactions, id), (found) =>
    found?.kind === "payment" ? found.record : null,
  );

export const readWithdrawal = (
  transactions: TransactionsRepository,
  id: TransactionId,
): Effect.Effect<Withdrawal | null> =>
  Effect.map(readFazoleRecord(transactions, id), (found) =>
    found?.kind === "withdrawal" ? found.record : null,
  );

const positiveOrNull = (value: number | null) =>
  value !== null && value > 0 ? value : null;

const paymentColumns = (payment: Payment) => ({
  createdAtSec: payment.createdAtSec,
  direction: "in",
  status: rowStatusOfPayment[payment.status],
  method: payment.method,
  amount: positiveOrNull(payment.bitcoin?.sats ?? null),
  mint: payment.bitcoin === null ? null : payment.bitcoin.mintUrl,
  unit: payment.bitcoin === null ? null : "sat",
  detailsJson: encodeDetails({
    app: "fazole",
    kind: "payment",
    amountCzk: payment.amountCzk,
    ...(payment.tipCzk === null ? {} : { tipCzk: payment.tipCzk }),
    vs: payment.vs,
    ...(payment.paidAtSec === null ? {} : { paidAtSec: payment.paidAtSec }),
    ...(payment.bitcoin === null ? {} : { bitcoin: payment.bitcoin }),
    ...(payment.cashuReceive === null
      ? {}
      : { cashuReceive: payment.cashuReceive }),
    ...(payment.payerPubkey === null
      ? {}
      : { payerPubkey: payment.payerPubkey }),
    ...(payment.hiddenAtSec === null
      ? {}
      : { hiddenAtSec: payment.hiddenAtSec }),
  }),
});

const receiptColumns = (receipt: Receipt) => ({
  createdAtSec: receipt.receivedAtSec,
  direction: "in",
  status: "ok",
  method: receipt.method,
  amount: receipt.sats,
  unit: "sat",
  detailsJson: encodeDetails({
    app: "fazole",
    kind: "receipt",
    operationId: receipt.operationId,
    ...(receipt.paymentId === null ? {} : { paymentId: receipt.paymentId }),
  }),
});

const directTransferColumns = (transfer: DirectTransfer) => ({
  createdAtSec: transfer.receivedAtSec,
  direction: "in",
  status: "ok",
  method: "cashu",
  amount: transfer.sats,
  mint: transfer.mintUrl,
  unit: "sat",
  note: transfer.note,
  detailsJson: encodeDetails({
    app: "fazole",
    kind: "direct",
    operationId: transfer.operationId,
    payerPubkey: transfer.payerPubkey,
    ...(transfer.czkPerBtc === null ? {} : { czkPerBtc: transfer.czkPerBtc }),
    ...(transfer.hiddenAtSec === null
      ? {}
      : { hiddenAtSec: transfer.hiddenAtSec }),
  }),
});

const withdrawalColumns = (withdrawal: Withdrawal) => ({
  createdAtSec: withdrawal.createdAtSec,
  direction: "out",
  status: rowStatusOfWithdrawal[withdrawal.status],
  method: withdrawal.kind,
  amount: withdrawal.amountSats,
  fee: positiveOrNull(withdrawal.feeSats),
  mint: withdrawal.mintUrl,
  unit: "sat",
  error: withdrawal.error === null ? null : withdrawal.error.slice(0, 1000),
  detailsJson: encodeDetails({
    app: "fazole",
    kind: "withdrawal",
    target: withdrawal.target,
    ...(withdrawal.quoteId === null ? {} : { quoteId: withdrawal.quoteId }),
    ...(withdrawal.invoice === null ? {} : { invoice: withdrawal.invoice }),
    ...(withdrawal.operationId === null
      ? {}
      : { operationId: withdrawal.operationId }),
    ...(withdrawal.requestId === null
      ? {}
      : { requestId: withdrawal.requestId }),
  }),
});

/** Evolu inserts omit empty optional columns instead of writing `null`. */
const withoutNulls = <C extends TransactionPatch>(
  columns: C,
): TransactionPatch =>
  Object.fromEntries(
    Object.entries(columns).filter(([, value]) => value !== null),
  );

const insertRow = (
  id: TransactionId,
  columns: ReturnType<
    | typeof paymentColumns
    | typeof receiptColumns
    | typeof directTransferColumns
    | typeof withdrawalColumns
  >,
): TransactionInsert => {
  const { createdAtSec, direction, status } = columns;
  return {
    ...withoutNulls(columns),
    id,
    createdAtSec,
    direction,
    status,
  };
};

export const insertPayment = (
  transactions: TransactionsRepository,
  payment: Payment,
) => transactions.insert(insertRow(payment.id, paymentColumns(payment)));

/** Writes the payment's current state; a row in an older shard moves to the active one. */
export const updatePayment = (
  transactions: TransactionsRepository,
  payment: Payment,
) => transactions.update(payment.id, paymentColumns(payment));

/** Records a receipt once: its id derives from the receive, so a replay writes nothing. */
export const insertReceipt = (
  transactions: TransactionsRepository,
  receipt: Receipt,
) =>
  transactions.insertIfAbsent(insertRow(receipt.id, receiptColumns(receipt)));

/** Records a direct transfer once: like a receipt's, its id derives from the receive. */
export const insertDirectTransfer = (
  transactions: TransactionsRepository,
  transfer: DirectTransfer,
) =>
  transactions.insertIfAbsent(
    insertRow(transfer.id, directTransferColumns(transfer)),
  );

export const updateDirectTransfer = (
  transactions: TransactionsRepository,
  transfer: DirectTransfer,
) => transactions.update(transfer.id, directTransferColumns(transfer));

export const insertWithdrawal = (
  transactions: TransactionsRepository,
  withdrawal: Withdrawal,
) =>
  transactions.insert(insertRow(withdrawal.id, withdrawalColumns(withdrawal)));

export const updateWithdrawal = (
  transactions: TransactionsRepository,
  withdrawal: Withdrawal,
) => transactions.update(withdrawal.id, withdrawalColumns(withdrawal));
