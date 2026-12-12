import {
  formatLightningDescription,
  type StoredOperation,
} from "@linky-fit/linkshu";
import {
  transactionIdForOperation,
  type MessageRecord,
  type TransactionCategory,
  type TransactionDirection,
  type TransactionRecord,
  type TransactionStatus,
} from "@linky-fit/linksync";
import { Option, Schema } from "effect";
import type { I18nKey } from "../i18n/index";
import { JsonValue } from "../types/json";
import { boundedMemo } from "../utils/boundedMemo";
import { isRecord } from "../utils/unknown";
import { asNonEmptyString } from "../utils/validation";
import {
  parseCashuPaymentRequestMessage,
  parseLinkyPaymentRequestDeclineMessage,
} from "./paymentRequestMessage";
import { createCashuTokenId } from "./cashuTokenIdentity";

export interface TransactionItem {
  amount: number | null;
  category: TransactionCategory;
  contactId: string | null;
  createdAtSec: number;
  details: JsonValue | null;
  direction: TransactionDirection;
  error: string | null;
  fee: number | null;
  hiddenReason: "duplicate" | null;
  id: string;
  isReturned: boolean;
  method: string | null;
  mint: string | null;
  note: string | null;
  pendingLabel: string | null;
  status: TransactionStatus;
  unit: string | null;
}

const decodeJsonValue = Schema.decodeUnknownOption(
  Schema.fromJsonString(JsonValue),
);
const parseJsonStringMemo = boundedMemo(
  (value: string): JsonValue | null => Option.getOrNull(decodeJsonValue(value)),
  5_000,
);

export const parseJsonValue = (value: string | null): JsonValue | null =>
  value ? parseJsonStringMemo(value) : null;

export const readJsonRecord = (
  value: JsonValue | null,
): Record<string, JsonValue> | null =>
  value !== null && isRecord(value) ? value : null;

export const readStringArrayFromJson = (
  value: JsonValue | null | undefined,
): string[] =>
  Array.isArray(value)
    ? value
        .map((e) => asNonEmptyString(e))
        .filter((e): e is string => e !== null)
    : [];

export const readRequestIdFromDetails = (
  details: JsonValue | null,
): string | null => asNonEmptyString(readJsonRecord(details)?.requestId);

const readUsedTokenIds = (details: JsonValue | null): string[] => {
  const rec = readJsonRecord(details);
  return [
    ...new Set([
      ...readStringArrayFromJson(rec?.usedTokenIds),
      ...readStringArrayFromJson(rec?.usedInputTokens).map(createCashuTokenId),
    ]),
  ];
};

const readIssuedTokenId = (details: JsonValue | null): string | null => {
  const rec = readJsonRecord(details);
  const storedId = asNonEmptyString(rec?.issuedTokenId);
  if (storedId) return storedId;
  const legacy = asNonEmptyString(rec?.issuedToken);
  return legacy ? createCashuTokenId(legacy) : null;
};

const mergeDetails = (
  primary: JsonValue | null,
  secondary: JsonValue | null,
): JsonValue | null => {
  const a = readJsonRecord(primary);
  const b = readJsonRecord(secondary);
  return a || b ? { ...(a ?? {}), ...(b ?? {}) } : null;
};

export const transactionTitleKey = ({
  category,
  direction,
  method,
}: Pick<TransactionItem, "category" | "direction" | "method">): I18nKey => {
  if (category === "lightning") {
    if (direction === "in")
      return method === "lightning_address"
        ? "transactionTopupLnAddress"
        : "transactionTopupInvoice";
    return method === "lightning_address"
      ? "transactionPaidLightningAddress"
      : "transactionPaidLightningInvoice";
  }
  if (category === "contacts")
    return direction === "in"
      ? "transactionReceivedFromContact"
      : "transactionSentToContact";
  if (method === "cashu_receive") return "transactionCashuInserted";
  if (method === "cashu_restore") return "transactionCashuRestored";
  return "transactionCashuIssued";
};

export const isPaymentRequestTransaction = (item: TransactionItem): boolean =>
  item.direction === "in" &&
  item.method === "cashu_chat" &&
  readRequestIdFromDetails(item.details) !== null;

const settledQuoteStatus = (op: StoredOperation): TransactionStatus | null => {
  if (op.kind === "send" || op.kind === "receive") return null;
  if (op.status === "paid" || op.status === "done") return "ok";
  if (op.status === "unpaid" || op.status === "failed") return "error";
  return null;
};

const makeOperationLookup = (operations: readonly StoredOperation[]) => {
  const byTxId = new Map<string, StoredOperation>();
  const byLegacy = new Map<string, StoredOperation>();
  for (const op of operations) {
    byTxId.set(transactionIdForOperation(op.id), op);
    if (op.kind === "melt" && op.quoteId !== null)
      byLegacy.set(`quote:${op.mint}|${op.quoteId}`, op);
    if (op.kind === "send" && op.tokenText !== null)
      byLegacy.set(`token:${createCashuTokenId(op.tokenText)}`, op);
    if (op.kind === "melt" && op.invoice !== null)
      byLegacy.set(`invoice:out:${op.invoice}`, op);
    if (op.kind === "topup" && op.invoice !== null)
      byLegacy.set(`invoice:in:${op.invoice}`, op);
  }
  return (
    id: string,
    direction: TransactionDirection,
    mint: string | null,
    details: JsonValue | null,
  ): StoredOperation | null => {
    const direct = byTxId.get(id);
    if (direct) return direct;
    const rec = readJsonRecord(details);
    const meltQuoteId = asNonEmptyString(rec?.meltQuoteId);
    const invoice = asNonEmptyString(rec?.lightningInvoice);
    const keys = [
      meltQuoteId && mint ? `quote:${mint}|${meltQuoteId}` : null,
      ...[readIssuedTokenId(details), ...readUsedTokenIds(details)].map(
        (tid) => (tid ? `token:${tid}` : null),
      ),
      invoice ? `invoice:${direction}:${invoice}` : null,
    ];
    for (const k of keys) {
      const op = k ? byLegacy.get(k) : undefined;
      if (op) return op;
    }
    return null;
  };
};

const statusRank: Record<TransactionStatus, number> = {
  ok: 0,
  pending: 1,
  declined: 2,
  error: 2,
};

const isBetterRecord = (a: TransactionItem, b: TransactionItem): boolean => {
  const diff = statusRank[a.status] - statusRank[b.status];
  if (diff !== 0) return diff < 0;
  if ((a.contactId === null) !== (b.contactId === null))
    return a.contactId !== null;
  return a.createdAtSec < b.createdAtSec;
};

export const buildTransactionHistory = (
  records: readonly TransactionRecord[],
  operations: readonly StoredOperation[],
): { transactions: TransactionItem[] } => {
  const operationFor = makeOperationLookup(operations);
  const eventKeyById = new Map<string, string>();
  const items = records
    .map((r): TransactionItem => {
      const details = parseJsonValue(r.detailsJson);
      const op = operationFor(r.id, r.direction, r.mint, details);
      const note = asNonEmptyString(r.note);
      const item: TransactionItem = {
        amount: r.amount,
        category: r.category,
        contactId: r.contactId,
        createdAtSec: r.createdAtSec,
        details,
        direction: r.direction,
        error: asNonEmptyString(r.error),
        fee: r.fee,
        hiddenReason: null,
        id: r.id,
        isReturned: op?.kind === "send" && op.status === "returned",
        method: asNonEmptyString(r.method),
        mint: asNonEmptyString(r.mint),
        note:
          r.category === "lightning" ? formatLightningDescription(note) : note,
        pendingLabel: asNonEmptyString(r.pendingLabel),
        status:
          r.status === "pending"
            ? ((op && settledQuoteStatus(op)) ?? "pending")
            : r.status,
        unit: asNonEmptyString(r.unit),
      };
      const gained = readStringArrayFromJson(
        readJsonRecord(details)?.gainedTokenIds,
      )[0];
      const eventKey = gained
        ? `gained:${gained}`
        : op
          ? `operation:${op.id}`
          : undefined;
      if (eventKey) eventKeyById.set(item.id, eventKey);
      return item;
    })
    .sort(
      (a, b) =>
        b.createdAtSec - a.createdAtSec ||
        (b.id < a.id ? -1 : b.id > a.id ? 1 : 0),
    );

  const requestById = new Map<string, TransactionItem>();
  const fulfillmentById = new Map<string, TransactionItem>();
  const emittedByToken = new Map<string, TransactionItem>();
  const spendByUsedToken = new Map<string, TransactionItem>();

  for (const item of items) {
    const reqId = readRequestIdFromDetails(item.details);
    if (reqId) {
      if (isPaymentRequestTransaction(item)) {
        if (!requestById.has(reqId)) requestById.set(reqId, item);
      } else if (item.status === "ok" && !fulfillmentById.has(reqId)) {
        fulfillmentById.set(reqId, item);
      }
    }
    if (item.status !== "ok") continue;
    const issued = readIssuedTokenId(item.details);
    if (issued && !emittedByToken.has(issued)) emittedByToken.set(issued, item);
    for (const tid of readUsedTokenIds(item.details)) {
      if (!spendByUsedToken.has(tid)) spendByUsedToken.set(tid, item);
    }
  }

  const folded = items.filter((item) => {
    const reqId = readRequestIdFromDetails(item.details);
    if (reqId) {
      if (isPaymentRequestTransaction(item))
        return requestById.get(reqId)?.id === item.id;
      if (requestById.has(reqId)) return false;
      if (item.status === "ok")
        return fulfillmentById.get(reqId)?.id === item.id;
    }
    const issued = readIssuedTokenId(item.details);
    return !issued || !spendByUsedToken.has(issued);
  });

  const bestByKey = new Map<string, TransactionItem>();
  for (const item of folded) {
    const key = eventKeyById.get(item.id);
    if (!key) continue;
    const cur = bestByKey.get(key);
    if (!cur || isBetterRecord(item, cur)) bestByKey.set(key, item);
  }

  const transactions = folded.map((item): TransactionItem => {
    const key = eventKeyById.get(item.id);
    let merged: TransactionItem =
      key && bestByKey.get(key) !== item
        ? { ...item, hiddenReason: "duplicate" }
        : item;

    for (const tid of readUsedTokenIds(merged.details)) {
      const emitted = emittedByToken.get(tid);
      if (emitted && emitted.id !== merged.id) {
        merged = {
          ...merged,
          details: mergeDetails(merged.details, emitted.details),
        };
        break;
      }
    }

    const reqId = readRequestIdFromDetails(item.details);
    const fulfillment =
      reqId && isPaymentRequestTransaction(item)
        ? fulfillmentById.get(reqId)
        : undefined;
    return fulfillment
      ? {
          ...merged,
          details: mergeDetails(merged.details, fulfillment.details),
        }
      : merged;
  });

  return { transactions };
};

export const deriveDeclinedRequestIds = (
  rows: readonly Pick<MessageRecord, "content" | "rumorId" | "createdAtSec">[],
): Set<string> => {
  const reqIdByRumorId = new Map<string, string>();
  for (const row of rows) {
    const content = row.content ?? "";
    if (!/creq[ab]/i.test(content)) continue;
    const rumorId = asNonEmptyString(row.rumorId);
    const reqId = rumorId
      ? (parseCashuPaymentRequestMessage(content)?.requestId ?? "").trim()
      : "";
    if (rumorId && reqId) reqIdByRumorId.set(rumorId, reqId);
  }
  const declined = new Set<string>();
  if (reqIdByRumorId.size === 0) return declined;
  for (const row of rows) {
    const content = row.content ?? "";
    if (!content.includes("linky:req-decline:v1")) continue;
    const rumorId = (
      parseLinkyPaymentRequestDeclineMessage(content)?.requestRumorId ?? ""
    ).trim();
    const reqId = rumorId ? reqIdByRumorId.get(rumorId) : undefined;
    if (reqId) declined.add(reqId);
  }
  return declined;
};

export const readRepeatablePayment = (
  item: TransactionItem,
  contactsById: ReadonlyMap<
    string,
    { lnAddress: string | null; npub: string | null }
  >,
): { amountSat: number; contactId: string } | null => {
  if (
    item.direction !== "out" ||
    item.status !== "ok" ||
    item.amount === null ||
    (item.unit && item.unit !== "sat") ||
    (item.method !== "cashu_chat" && item.method !== "lightning_address") ||
    !item.contactId
  )
    return null;
  const contact = contactsById.get(item.contactId);
  return contact && (contact.npub || contact.lnAddress)
    ? { amountSat: item.amount, contactId: item.contactId }
    : null;
};
