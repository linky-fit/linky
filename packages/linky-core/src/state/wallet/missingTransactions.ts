import {
  formatLightningDescription,
  getLightningInvoicePreview,
  type StoredOperation,
} from "@linky-fit/linkshu";
import {
  deriveTransactionCategory,
  transactionIdForOperation,
  type TransactionId,
} from "@linky-fit/linksync";
import type { TokenSource } from "../../lib/cashuReceiveEvent";
import { createCashuTokenId } from "../../lib/cashuTokenIdentity";
import { readCashuTokenMemo } from "../../lib/tokenMessageInfo";
import {
  paidMeltFee,
  parseJsonValue,
  readIssuedTokenReferenceId,
  readJsonRecord,
  readStringArrayFromJson,
  readTokenReferenceIds,
  type HistoryRecord,
} from "../../lib/transactionHistory";
import type { JsonValue } from "../../types/json";
import { boundedMemo } from "../../utils/boundedMemo";
import { asNonEmptyString } from "../../utils/validation";
import { buildTransactionInsertPayload } from "./paymentLog";

// Every rebuild asks for each one again, so a cache smaller than the wallet's history never hits.
const NOTE_CACHE_SIZE = 20_000;

const invoiceNote = boundedMemo(
  (invoice: string) =>
    formatLightningDescription(
      getLightningInvoicePreview(invoice)?.description ?? null,
    ),
  NOTE_CACHE_SIZE,
);
const tokenNote = boundedMemo(readCashuTokenMemo, NOTE_CACHE_SIZE);

/**
 * Whether the operation proves money entered or left the wallet. An `issued`
 * send may still be taken back, a `done` receive or deferral may have been
 * discarded, and an envelope's payment is its recurring run's or its melt's.
 */
export const movedMoney = (operation: StoredOperation): boolean => {
  switch (operation.kind) {
    case "topup":
      return operation.status === "done";
    case "melt":
      return operation.status === "paid";
    case "send":
      return operation.status === "done" || operation.status === "externalized";
    case "receive":
      return operation.receivedAt !== undefined;
    case "autoswap":
    case "deferredReceive":
    case "envelope":
      return false;
  }
};

/** The invoices this wallet paid to itself: autoswaps, and topups and melts sharing one. */
const ownInvoices = (operations: readonly StoredOperation[]) => {
  const own = new Set<string>();
  const kindByInvoice = new Map<string, StoredOperation["kind"]>();
  for (const { invoice, kind } of operations) {
    if (invoice === null) continue;
    const seen = kindByInvoice.get(invoice);
    if (kind === "autoswap" || (seen !== undefined && seen !== kind))
      own.add(invoice);
    kindByInvoice.set(invoice, kind);
  }
  return own;
};

/** Every id, quote, token and invoice the rows name, those of Fazole's rows included. */
const recordedKeys = (records: readonly HistoryRecord[]) => {
  const keys = new Set<string>();
  const add = (value: JsonValue | undefined) => {
    const key = asNonEmptyString(value);
    if (key !== null) keys.add(key);
  };
  for (const { detailsJson, id } of records) {
    keys.add(id);
    const details = parseJsonValue(detailsJson);
    const record = readJsonRecord(details);
    if (record === null) continue;
    for (const source of [
      record,
      readJsonRecord(record.bitcoin ?? null),
      readJsonRecord(record.cashuReceive ?? null),
    ]) {
      add(source?.operationId);
      add(source?.quoteId);
      add(source?.invoice);
    }
    add(record.meltQuoteId);
    // Another quote may have paid the invoice after this one failed.
    if (!record.meltQuoteId) add(record.lightningInvoice);
    add(readIssuedTokenReferenceId(details) ?? undefined);
    for (const tokenId of [
      ...readTokenReferenceIds(details, "usedTokenIds", "usedInputTokens"),
      ...readStringArrayFromJson(record.gainedTokenIds),
    ])
      keys.add(tokenId);
    for (const token of [record.gainedToken, record.acceptedToken])
      if (typeof token === "string") keys.add(createCashuTokenId(token));
  }
  return keys;
};

const eventOf = (operation: StoredOperation, source: TokenSource | null) => {
  const { amount, feePaid = 0, invoice, kind } = operation;
  const tokenText = operation.tokenText ?? "";
  switch (kind) {
    case "topup":
      return {
        direction: "in",
        method: "lightning_invoice",
        amount,
        note: operation.note ?? (invoice && invoiceNote(invoice)),
        details: { lightningInvoice: invoice },
      } as const;
    case "melt":
      return {
        direction: "out",
        method: "lightning_invoice",
        amount,
        fee: paidMeltFee(operation),
        note: invoice && invoiceNote(invoice),
        details: { lightningInvoice: invoice, meltQuoteId: operation.quoteId },
      } as const;
    case "receive":
      return {
        direction: "in",
        method: "cashu_receive",
        amount: amount - feePaid,
        contactId: source?.contactId ?? null,
        note: tokenNote(tokenText) ?? source?.note ?? null,
      } as const;
    default:
      return {
        direction: "out",
        method: "cashu_emit",
        amount,
        note: tokenNote(tokenText),
        details: { issuedToken: tokenText },
      } as const;
  }
};

/** Whether the row holds a label and nothing about how the payment was made. */
const isLabelRow = ({ detailsJson, method }: HistoryRecord): boolean =>
  method === null && detailsJson === null;

/**
 * The payments among `operations` that no row records: the device never wrote
 * it, or the transactions scope has forgotten its shard. When a row may record
 * one it is left out, as a doubled payment is worse than a missing one. One
 * with only a label row takes that row's id and label, so it replaces it.
 */
export const missingTransactions = (
  records: readonly HistoryRecord[],
  operations: readonly StoredOperation[],
  sourceOf: (tokenId: string) => TokenSource | null,
): HistoryRecord[] => {
  const labelById = new Map<TransactionId, string | null>();
  const recorded = recordedKeys(
    records.filter((record) => {
      if (isLabelRow(record)) labelById.set(record.id, record.label);
      return !isLabelRow(record);
    }),
  );
  const own = ownInvoices(operations);
  // The token of a recorded envelope may also be known as a send.
  for (const { id, kind, tokenText } of operations)
    if (
      kind === "envelope" &&
      tokenText !== null &&
      recorded.has(transactionIdForOperation(id))
    )
      recorded.add(createCashuTokenId(tokenText));

  return operations.flatMap((operation) => {
    const { invoice, kind, quoteId, tokenText } = operation;
    const tokenId = tokenText === null ? null : createCashuTokenId(tokenText);
    const id = transactionIdForOperation(operation.id);
    if (
      !movedMoney(operation) ||
      (invoice !== null && own.has(invoice)) ||
      [id, operation.id, quoteId, invoice, tokenId].some(
        (key) => key !== null && recorded.has(key),
      )
    )
      return [];
    const createdAtSec = operation.receivedAt ?? operation.createdAt;
    const payload = buildTransactionInsertPayload({
      createdAtSec,
      event: {
        ...eventOf(operation, tokenId === null ? null : sourceOf(tokenId)),
        mint: operation.mint,
        status: "ok",
        unit: operation.unit,
      },
    });
    const method = payload.method ?? null;
    const direction = kind === "topup" || kind === "receive" ? "in" : "out";
    const detailsJson = JSON.stringify({
      ...readJsonRecord(parseJsonValue(payload.detailsJson ?? null)),
      fromOperation: true,
    });
    return [
      {
        id,
        createdAtSec,
        direction,
        status: "ok",
        category: deriveTransactionCategory(method),
        amount: payload.amount ?? null,
        contactId: payload.contactId ?? null,
        detailsJson,
        error: null,
        fee: payload.fee ?? null,
        label: labelById.get(id) ?? null,
        method,
        mint: payload.mint ?? null,
        note: payload.note ?? null,
        pendingLabel: null,
        unit: payload.unit ?? null,
        // Only what the operation proves: the payment's own row may still sync, and this one must not overwrite it.
        missingRow: {
          id,
          createdAtSec,
          direction,
          status: "ok",
          ...(payload.amount ? { amount: payload.amount } : {}),
          ...(payload.mint ? { mint: payload.mint } : {}),
          ...(payload.unit ? { unit: payload.unit } : {}),
        },
      },
    ];
  });
};
