import {
  formatLightningDescription,
  type OperationId,
  type StoredOperation,
} from "@linky-fit/linkshu";
import {
  transactionIdForOperation,
  type MessageRecord,
  type TransactionId,
  type TransactionCategory,
  type TransactionDirection,
  type TransactionRecord,
  type TransactionStatus,
} from "@linky-fit/linksync";
import { Option, Schema } from "effect";
import type { I18nKey } from "../i18n/index";
import { JsonValue } from "../types/json";
import { boundedMemo } from "../utils/boundedMemo";
import { normalizeMintUrl } from "../utils/mint";
import { isRecord } from "../utils/unknown";
import { asNonEmptyString } from "../utils/validation";
import {
  parseCashuPaymentRequestMessage,
  parseLinkyPaymentRequestDeclineMessage,
} from "./paymentRequestMessage";
import { createCashuTokenId } from "./cashuTokenIdentity";

/** Why a row stays out of the history: another row records the same event, or it is a request whose payments are listed. */
export type TransactionHiddenReason = "duplicate" | "paidRequest";

export interface TransactionItem {
  amount: number | null;
  category: TransactionCategory;
  contactId: string | null;
  createdAtSec: number;
  details: JsonValue | null;
  direction: TransactionDirection;
  error: string | null;
  fee: number | null;
  hiddenReason: TransactionHiddenReason | null;
  /** The labelled rows this one stands for; removing the label clears theirs too. */
  hiddenLabelIds: readonly TransactionId[];
  id: TransactionId;
  /** Its send was taken back, wholly or in part; linkshu does not record which. */
  isReturned: boolean;
  /** The user's private label. */
  label: string | null;
  /** The operation that holds the label, for a payment labelled before it had a row. */
  labelOperationId: OperationId | null;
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
  Infinity,
);

export const parseJsonValue = (value: string | null): JsonValue | null => {
  if (!value) return null;
  return parseJsonStringMemo(value);
};

export const readJsonRecord = (
  value: JsonValue | null,
): Record<string, JsonValue> | null =>
  value !== null && isRecord(value) ? value : null;

export const readStringArrayFromJson = (
  value: JsonValue | null | undefined,
): string[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => asNonEmptyString(entry))
    .filter((entry): entry is string => entry !== null);
};

export const readRequestIdFromDetails = (
  details: JsonValue | null,
): string | null => {
  const detailRecord = readJsonRecord(details);
  return asNonEmptyString(detailRecord?.requestId);
};

export const readIssuedTokenFromDetails = (
  details: JsonValue | null,
): string | null => {
  const detailRecord = readJsonRecord(details);
  return asNonEmptyString(detailRecord?.issuedToken);
};

export const readTokenReferenceIds = (
  details: JsonValue | null,
  idKey: string,
  legacyTokenKey: string,
): string[] => {
  const detailRecord = readJsonRecord(details);
  const storedIds = readStringArrayFromJson(detailRecord?.[idKey]);
  const legacyTokens = readStringArrayFromJson(detailRecord?.[legacyTokenKey]);
  return Array.from(
    new Set([
      ...storedIds,
      ...legacyTokens.map((token) => createCashuTokenId(token)),
    ]),
  );
};

export const readIssuedTokenReferenceId = (
  details: JsonValue | null,
): string | null => {
  const detailRecord = readJsonRecord(details);
  const storedId = asNonEmptyString(detailRecord?.issuedTokenId);
  if (storedId) return storedId;
  const legacyToken = readIssuedTokenFromDetails(details);
  return legacyToken ? createCashuTokenId(legacyToken) : null;
};

const mergeDetailRecords = (
  primary: JsonValue | null,
  secondary: JsonValue | null,
): JsonValue | null => {
  const primaryRecord = readJsonRecord(primary);
  const secondaryRecord = readJsonRecord(secondary);

  if (!primaryRecord && !secondaryRecord) return null;

  return {
    ...(primaryRecord ?? {}),
    ...(secondaryRecord ?? {}),
  };
};

/** The Lightning address or the server a payment out went to. */
export const readPaidTo = (
  item: Pick<TransactionItem, "details" | "direction">,
): { lightningAddress: string | null; host: string | null } => {
  const details =
    item.direction === "out" ? readJsonRecord(item.details) : null;
  const postUrl = asNonEmptyString(details?.postUrl);
  return {
    lightningAddress: asNonEmptyString(details?.lightningAddress),
    host: postUrl && hostOf(postUrl),
  };
};

const hostOf = (url: string): string | null => {
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
};

/** Whether the payment came from someone who is not a saved contact. */
export const hasUnknownSender = ({
  details,
}: Pick<TransactionItem, "details">): boolean =>
  asNonEmptyString(readJsonRecord(details)?.unknownContactId) !== null;

/** How a token reached the wallet, as far as the row tells. */
const receivedTokenTitleKey = ({
  contactId,
  details,
}: Pick<TransactionItem, "contactId" | "details">): I18nKey => {
  if (contactId !== null) return "transactionReceivedFromContact";
  if (readRequestIdFromDetails(details) !== null)
    return "transactionReceivedForRequest";
  const record = readJsonRecord(details);
  if (hasUnknownSender({ details })) return "transactionReceivedFromUnknown";
  // A claim from the user's Lightning address is the one receive stored
  // without the token it gained; one made up from its operation can't tell.
  return record?.fromOperation ||
    record?.gainedTokenIds ||
    record?.gainedToken ||
    record?.acceptedToken
    ? "transactionCashuReceived"
    : "transactionCashuInserted";
};

/** The title of a history row that names neither a contact nor who was paid. */
export const transactionTitleKey = (
  item: Pick<
    TransactionItem,
    "category" | "contactId" | "details" | "direction" | "method"
  >,
): I18nKey => {
  const { category, contactId, details, direction, method } = item;
  if (category === "lightning") {
    if (direction === "in") {
      return method === "lightning_address"
        ? "transactionTopupLnAddress"
        : "transactionTopupInvoice";
    }
    return method === "lightning_address"
      ? "transactionPaidLightningAddress"
      : "transactionPaidLightningInvoice";
  }
  if (category === "contacts") {
    if (direction === "in") return "transactionReceivedFromContact";
    return contactId === null && readRequestIdFromDetails(details) !== null
      ? "transactionPaidRequest"
      : "transactionSentToContact";
  }
  if (method === "cashu_receive") return receivedTokenTitleKey(item);
  if (method === "cashu_restore") return "transactionCashuRestored";
  return "transactionCashuIssued";
};

export const requestMintsFromDetails = (details: JsonValue | null) =>
  readStringArrayFromJson(readJsonRecord(details)?.mintUrls);

export const isPaymentRequestTransaction = (item: TransactionItem): boolean => {
  return (
    item.direction === "in" &&
    item.method === "cashu_chat" &&
    readRequestIdFromDetails(item.details) !== null
  );
};

/**
 * The mint's final answer on a quote. Transfers settle nothing: a send is
 * `done` once handed to the outbox, before any relay took the message.
 */
const settledQuoteStatus = (
  operation: StoredOperation,
): TransactionStatus | null => {
  if (operation.kind === "send" || operation.kind === "receive") return null;
  if (operation.status === "paid" || operation.status === "done") return "ok";
  if (operation.status === "unpaid" || operation.status === "failed")
    return "error";
  return null;
};

/** Finds the operation a row records: by its id, or for rows written before ids were derived, by quote, token or invoice; a Fazole row may name it by id. */
const makeOperationLookup = (operations: readonly StoredOperation[]) => {
  const byTransactionId = new Map<string, StoredOperation>();
  const byLegacyKey = new Map<string, StoredOperation>();
  for (const operation of operations) {
    byTransactionId.set(transactionIdForOperation(operation.id), operation);
    byLegacyKey.set(`operation:${operation.id}`, operation);
    if (operation.kind === "melt" && operation.quoteId !== null)
      byLegacyKey.set(
        `quote:${operation.mint}|${operation.quoteId}`,
        operation,
      );
    if (operation.kind === "send" && operation.tokenText !== null)
      byLegacyKey.set(
        `token:${createCashuTokenId(operation.tokenText)}`,
        operation,
      );
    if (operation.kind === "melt" && operation.invoice !== null)
      byLegacyKey.set(`invoice:out:${operation.invoice}`, operation);
    if (operation.kind === "topup" && operation.invoice !== null)
      byLegacyKey.set(`invoice:in:${operation.invoice}`, operation);
  }

  return (
    { direction, id, method, mint }: HistoryRecord,
    details: JsonValue | null,
  ) => {
    const direct = byTransactionId.get(id);
    if (direct) return direct;
    const record = readJsonRecord(details);
    const meltQuoteId =
      direction === "out"
        ? asNonEmptyString(record?.meltQuoteId ?? record?.quoteId)
        : null;
    const tokenIds = [
      readIssuedTokenReferenceId(details),
      ...readTokenReferenceIds(details, "usedTokenIds", "usedInputTokens"),
    ];
    const cashuReceive = readJsonRecord(record?.cashuReceive ?? null);
    const operationId = asNonEmptyString(
      record?.operationId ?? cashuReceive?.operationId,
    );
    // A Fazole payment settled another way keeps its unpaid Lightning invoice.
    const settledInvoice =
      method === "lightning"
        ? readJsonRecord(record?.bitcoin ?? null)?.invoice
        : undefined;
    const invoice = asNonEmptyString(
      record?.lightningInvoice ?? record?.invoice ?? settledInvoice,
    );
    const keys = [
      operationId ? `operation:${operationId}` : null,
      meltQuoteId && mint ? `quote:${mint}|${meltQuoteId}` : null,
      ...tokenIds.map((tokenId) => (tokenId ? `token:${tokenId}` : null)),
      // Another quote may have paid the invoice after this one failed.
      invoice && !meltQuoteId ? `invoice:${direction}:${invoice}` : null,
    ];
    for (const key of keys) {
      const operation = key ? byLegacyKey.get(key) : undefined;
      if (operation) return operation;
    }
    return null;
  };
};

/** Everything a paid melt took beyond the invoice; null while its operation does not say. */
export const paidMeltFee = (operation: StoredOperation): number | null =>
  operation.kind === "melt" &&
  operation.status === "paid" &&
  operation.feePaid !== undefined &&
  operation.swapFee !== undefined
    ? operation.feePaid + operation.swapFee
    : null;

/** A swap belongs to this receipt only when it names the original operation. */
export const receiptSwaps = (
  item: Pick<TransactionItem, "id" | "direction" | "mint">,
  operations: readonly StoredOperation[],
) =>
  item.direction === "in" && item.mint
    ? operations.filter(
        (op) =>
          op.kind === "autoswap" &&
          (op.status === "done" || op.status === "pending") &&
          op.sourceOperationId !== undefined &&
          transactionIdForOperation(op.sourceOperationId) === item.id &&
          normalizeMintUrl(op.sourceMint) === normalizeMintUrl(item.mint),
      )
    : [];

export const receiptSwapFee = (
  swap: StoredOperation,
  operations: readonly StoredOperation[],
): number | null => {
  if (swap.status !== "done" || !swap.invoice || !swap.sourceMint) return null;
  const melt = operations.find(
    (op) =>
      op.kind === "melt" &&
      op.status === "paid" &&
      op.invoice === swap.invoice &&
      op.mint === swap.sourceMint,
  );
  return melt ? paidMeltFee(melt) : null;
};

/** A stored row, or one made up from its operation for a payment that has none. */
export type HistoryRecord = Omit<
  TransactionRecord,
  "createdAt" | "iconKind" | "ownerId" | "updatedAt"
>;

const toTransactionItem = (
  record: HistoryRecord,
  operation: StoredOperation | null,
  details: JsonValue | null,
): TransactionItem => ({
  amount: record.amount,
  category: record.category,
  contactId: record.contactId,
  createdAtSec: record.createdAtSec,
  details,
  direction: record.direction,
  error: asNonEmptyString(record.error),
  // Rows settled after a wait were stored without the fee, or a part of it.
  fee: (operation && paidMeltFee(operation)) ?? record.fee,
  hiddenLabelIds:
    operation?.label !== undefined && record.label !== null ? [record.id] : [],
  hiddenReason: null,
  id: record.id,
  isReturned: operation?.kind === "send" && operation.status === "returned",
  label: operation?.label ?? record.label,
  labelOperationId:
    operation &&
    (operation.label !== undefined ||
      readJsonRecord(details)?.fromOperation === true)
      ? operation.id
      : null,
  method: asNonEmptyString(record.method),
  mint: asNonEmptyString(record.mint),
  note:
    record.category === "lightning"
      ? formatLightningDescription(asNonEmptyString(record.note))
      : asNonEmptyString(record.note),
  pendingLabel: asNonEmptyString(record.pendingLabel),
  // A pending row follows its operation to the mint's final answer; a row a
  // receipt confirmed keeps its word.
  status:
    record.status === "pending"
      ? ((operation && settledQuoteStatus(operation)) ?? "pending")
      : record.status,
  unit: asNonEmptyString(record.unit),
});

const statusRank: Record<TransactionStatus, number> = {
  ok: 0,
  pending: 1,
  declined: 2,
  error: 2,
};

/** The row that best records an event: settled first, then with a contact, then the earliest. */
const isBetterRecord = (
  candidate: TransactionItem,
  current: TransactionItem,
): boolean => {
  const rankDiff = statusRank[candidate.status] - statusRank[current.status];
  if (rankDiff !== 0) return rankDiff < 0;
  if ((candidate.contactId === null) !== (current.contactId === null))
    return candidate.contactId !== null;
  return candidate.createdAtSec < current.createdAtSec;
};

/**
 * The row with what it lacks from a row it stands for. In the details the
 * other row wins: the issue of a token names the inputs it was made from.
 */
export const fillFrom = (
  item: TransactionItem,
  other: TransactionItem,
): TransactionItem => ({
  ...item,
  amount: item.amount ?? other.amount,
  category: item.method === null ? other.category : item.category,
  contactId: item.contactId ?? other.contactId,
  details: mergeDetailRecords(item.details, other.details),
  fee: item.fee ?? other.fee,
  hiddenLabelIds: [
    ...item.hiddenLabelIds,
    ...other.hiddenLabelIds,
    ...(other.label === null ? [] : [other.id]),
  ],
  label: item.label ?? other.label,
  method: item.method ?? other.method,
  mint: item.mint ?? other.mint,
  note: item.note ?? other.note,
  unit: item.unit ?? other.unit,
});

/** Hides each row that `keptFor` names another row for, which takes over what it knew. */
const foldDuplicates = (
  items: readonly TransactionItem[],
  keptFor: (item: TransactionItem) => TransactionItem | undefined,
): TransactionItem[] => {
  const filledById = new Map<string, TransactionItem>();
  const hiddenIds = new Set<string>();
  for (const item of items) {
    const kept = item.hiddenReason === null ? keptFor(item) : undefined;
    if (!kept || kept.id === item.id) continue;
    hiddenIds.add(item.id);
    filledById.set(kept.id, fillFrom(filledById.get(kept.id) ?? kept, item));
  }
  return items.map((item) =>
    hiddenIds.has(item.id)
      ? { ...item, hiddenReason: "duplicate" }
      : (filledById.get(item.id) ?? item),
  );
};

/** Folds the row that issued a token into the settled one that spent it. */
const foldIssuedTokens = (
  items: readonly TransactionItem[],
): TransactionItem[] => {
  const spendByTokenId = new Map<string, TransactionItem>();
  for (const item of items) {
    if (item.status !== "ok") continue;
    // Up to linky-v26.12.2, sending an issued token wrote both into one row.
    const issuedTokenId = readIssuedTokenReferenceId(item.details);
    for (const tokenId of readTokenReferenceIds(
      item.details,
      "usedTokenIds",
      "usedInputTokens",
    )) {
      if (tokenId !== issuedTokenId && !spendByTokenId.has(tokenId))
        spendByTokenId.set(tokenId, item);
    }
  }
  return foldDuplicates(items, (item) =>
    spendByTokenId.get(readIssuedTokenReferenceId(item.details) ?? ""),
  );
};

/** Folds the rows of one event into the one that best records it. */
const foldEvents = (
  items: readonly TransactionItem[],
  eventKeyById: ReadonlyMap<string, string>,
): TransactionItem[] => {
  const bestByEventKey = new Map<string, TransactionItem>();
  for (const item of items) {
    const eventKey = eventKeyById.get(item.id);
    if (eventKey === undefined || item.hiddenReason !== null) continue;
    const best = bestByEventKey.get(eventKey);
    if (!best || isBetterRecord(item, best)) bestByEventKey.set(eventKey, item);
  }
  return foldDuplicates(items, (item) =>
    bestByEventKey.get(eventKeyById.get(item.id) ?? ""),
  );
};

/** Names the event a row records, so that rows of one event are listed once. */
const eventKeyOf = (
  item: TransactionItem,
  operation: StoredOperation | null,
): string | undefined => {
  if (isPaymentRequestTransaction(item))
    return `request:${readRequestIdFromDetails(item.details)}`;
  // The gained token names one receipt across writers that derived
  // different ids for it (an older app version used random ids).
  const gainedTokenId = readStringArrayFromJson(
    readJsonRecord(item.details)?.gainedTokenIds,
  )[0];
  if (gainedTokenId) return `gained:${gainedTokenId}`;
  return operation ? `operation:${operation.id}` : undefined;
};

/**
 * The history view over the repository's records and the wallet's
 * operations: sorted, with pending rows settled by their operation. Every
 * record is in it; one that another stands for has a `hiddenReason`.
 */
export const buildTransactionHistory = (
  records: readonly HistoryRecord[],
  operations: readonly StoredOperation[],
): {
  transactions: TransactionItem[];
} => {
  const operationFor = makeOperationLookup(operations);
  const eventKeyById = new Map<string, string>();
  const items = records.map((record) => {
    const details = parseJsonValue(record.detailsJson);
    const operation = operationFor(record, details);
    const item = toTransactionItem(record, operation, details);
    const eventKey = eventKeyOf(item, operation);
    if (eventKey !== undefined) eventKeyById.set(item.id, eventKey);
    return item;
  });
  items.sort((left, right) => {
    const createdAtDiff = right.createdAtSec - left.createdAtSec;
    if (createdAtDiff !== 0) return createdAtDiff;
    return right.id < left.id ? -1 : right.id > left.id ? 1 : 0;
  });

  return { transactions: foldEvents(foldIssuedTokens(items), eventKeyById) };
};

export const deriveDeclinedRequestIds = (
  nostrMessageRows: readonly Pick<
    MessageRecord,
    "content" | "rumorId" | "createdAtSec"
  >[],
): Set<string> => {
  const requestIdByRumorId = new Map<string, string>();
  const latestDeclineAtByRequestId = new Map<string, number>();

  for (const row of nostrMessageRows) {
    const content = row.content ?? "";
    if (!/creq[ab]/i.test(content)) continue;
    const rumorId = asNonEmptyString(row.rumorId);
    if (!rumorId) continue;
    const requestInfo = parseCashuPaymentRequestMessage(content);
    const requestId = (requestInfo?.requestId ?? "").trim();

    if (requestId) {
      requestIdByRumorId.set(rumorId, requestId);
    }
  }
  if (requestIdByRumorId.size === 0) return new Set();

  for (const row of nostrMessageRows) {
    const content = row.content ?? "";
    if (!content.includes("linky:req-decline:v1")) continue;
    const declineInfo = parseLinkyPaymentRequestDeclineMessage(content);
    const requestRumorId = (declineInfo?.requestRumorId ?? "").trim();
    if (!requestRumorId) continue;

    const requestId = requestIdByRumorId.get(requestRumorId);
    if (!requestId) continue;

    const createdAtSec = row.createdAtSec;
    const previousCreatedAtSec = latestDeclineAtByRequestId.get(requestId);
    if (
      previousCreatedAtSec !== undefined &&
      createdAtSec !== null &&
      previousCreatedAtSec > createdAtSec
    ) {
      continue;
    }

    latestDeclineAtByRequestId.set(requestId, createdAtSec ?? 0);
  }

  return new Set(latestDeclineAtByRequestId.keys());
};

/**
 * A completed outgoing payment to a saved contact that can be turned into a
 * recurring payment with the same recipient and amount.
 */
export const readRepeatablePayment = (
  item: TransactionItem,
  contactsById: ReadonlyMap<
    string,
    { lnAddress: string | null; npub: string | null }
  >,
): { amountSat: number; contactId: string } | null => {
  if (item.direction !== "out" || item.status !== "ok") return null;
  if (item.amount === null || (item.unit && item.unit !== "sat")) return null;
  if (item.method !== "cashu_chat" && item.method !== "lightning_address") {
    return null;
  }
  if (!item.contactId) return null;
  const contact = contactsById.get(item.contactId);
  if (!contact || (!contact.npub && !contact.lnAddress)) return null;
  return { amountSat: item.amount, contactId: item.contactId };
};
