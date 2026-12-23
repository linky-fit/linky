import {
  formatLightningDescription,
  getLightningInvoicePreview,
  type StoredOperation,
} from "@linky-fit/linkshu";
import {
  deriveTransactionCategory,
  transactionIdForOperation,
  type TransactionRecord,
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
 * send may still be taken back, and a `done` receive or deferral may have been
 * discarded.
 */
export const movedMoney = (operation: StoredOperation): boolean => {
  switch (operation.kind) {
    case "topup":
      return operation.status === "done";
    case "melt":
      return operation.status === "paid";
    case "envelope":
      return operation.status === "done";
    case "send":
      return operation.status === "done" || operation.status === "externalized";
    case "receive":
      return operation.receivedAt !== undefined;
    case "autoswap":
    case "deferredReceive":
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

/** Mints number their quotes on their own, so a quote id alone names no payment. */
const quoteKey = (
  direction: TransactionRecord["direction"],
  mint: string | null,
  quoteId: string,
) => `${direction}|${mint ?? ""}|${quoteId}`;

/** Every id, quote, token and invoice the rows name, those of Fazole's rows included. */
const recordedKeys = (records: readonly TransactionRecord[]) => {
  const keys = new Set<string>();
  const add = (value: JsonValue | undefined) => {
    const key = asNonEmptyString(value);
    if (key !== null) keys.add(key);
  };
  for (const { detailsJson, direction, id, mint } of records) {
    const addQuote = (value: JsonValue | undefined) => {
      const quoteId = asNonEmptyString(value);
      if (quoteId !== null) keys.add(quoteKey(direction, mint, quoteId));
    };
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
      addQuote(source?.quoteId);
      if (!source?.quoteId) add(source?.invoice);
    }
    addQuote(record.meltQuoteId);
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

/**
 * The payments among `operations` that no row records: the device never wrote
 * it, or the transactions scope has forgotten its shard. When a row may record
 * one it is left out, as a doubled payment is worse than a missing one.
 */
export const missingTransactions = (
  records: readonly TransactionRecord[],
  operations: readonly StoredOperation[],
  sourceOf: (tokenId: string) => TokenSource | null,
): HistoryRecord[] => {
  const recorded = recordedKeys(records);
  const own = ownInvoices(operations);
  // The token of a recorded envelope may also be known as a send.
  for (const { id, kind, tokenText } of operations)
    if (
      kind === "envelope" &&
      tokenText !== null &&
      recorded.has(transactionIdForOperation(id))
    )
      recorded.add(createCashuTokenId(tokenText));

  const spentElsewhere = new Set(
    operations.flatMap((operation) =>
      (operation.kind === "melt" || operation.kind === "send") &&
      movedMoney(operation)
        ? [operation.tokenText]
        : [],
    ),
  );

  return operations.flatMap((operation) => {
    const { invoice, kind, quoteId, tokenText } = operation;
    const tokenId = tokenText === null ? null : createCashuTokenId(tokenText);
    const id = transactionIdForOperation(operation.id);
    const direction = kind === "topup" || kind === "receive" ? "in" : "out";
    // A row whose mint has not synced yet may be any mint's.
    const quoteKeys =
      quoteId === null
        ? []
        : [operation.mint, null].map((mint) =>
            quoteKey(direction, mint, quoteId),
          );
    if (
      !movedMoney(operation) ||
      (kind === "envelope" && spentElsewhere.has(tokenText)) ||
      (invoice !== null && own.has(invoice)) ||
      [id, operation.id, ...quoteKeys, invoice, tokenId].some(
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
        label: null,
        method,
        mint: payload.mint ?? null,
        note: payload.note ?? null,
        pendingLabel: null,
        unit: payload.unit ?? null,
      },
    ];
  });
};
