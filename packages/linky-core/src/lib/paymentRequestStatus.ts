import {
  decodePaymentRequestPayload,
  PaymentRequestId,
} from "@linky-fit/linkshu/payment-request";
import type { StoredOperation } from "@linky-fit/linkshu";
import {
  transactionIdForOperation,
  type TransactionRecord,
} from "@linky-fit/linksync";
import type { LocalNostrMessage } from "../types/appTypes";
import { normalizeMintUrl } from "../utils/mint";
import { boundedMemo } from "../utils/boundedMemo";
import { isRecord } from "../utils/unknown";
import { trimString } from "../utils/validation";
import {
  parseCashuPaymentRequestMessage,
  type CashuPaymentRequestMessageInfo,
  parseLinkyPaymentRequestDeclineMessage,
} from "./paymentRequestMessage";
import { extractCashuTokenFromText } from "./tokenText";
import {
  buildTransactionHistory,
  fillFrom,
  hasUnknownSender,
  isPaymentRequestTransaction,
  parseJsonValue,
  readRequestIdFromDetails,
  requestMintsFromDetails,
  type HistoryRecord,
  type TransactionItem,
} from "./transactionHistory";

type PaymentRequestAnswer = "declined" | "paid" | "pending";
export type PaymentRequestStatus = PaymentRequestAnswer | "requested";

type ConversationMessage = Pick<
  LocalNostrMessage,
  | "content"
  | "createdAtSec"
  | "direction"
  | "replyToId"
  | "rumorId"
  | "status"
  | "localOnly"
>;

/** The sats that reached the wallet from payloads naming each request id. */
export type ReceivedSatByRequestId = ReadonlyMap<
  PaymentRequestId,
  ReadonlyMap<string, number>
>;

const isSatReceive = (record: HistoryRecord): boolean =>
  record.direction === "in" &&
  record.status === "ok" &&
  record.method === "cashu_receive" &&
  record.unit === "sat";

/**
 * Sums the successful sat receives of the payment history by the request id
 * their payload named, a receive that several rows record once.
 */
export const receivedSatByRequestId = (
  records: readonly HistoryRecord[],
): ReceivedSatByRequestId => {
  const received = new Map<PaymentRequestId, Map<string, number>>();
  const { transactions } = buildTransactionHistory(
    records.filter(isSatReceive),
    [],
  );
  for (const {
    amount,
    details,
    hiddenReason,
    mint: receiveMint,
  } of transactions) {
    const requestId = readRequestIdFromDetails(details);
    if (requestId === null || amount === null || hiddenReason !== null)
      continue;
    const id = PaymentRequestId.make(requestId);
    const amounts = received.get(id) ?? new Map<string, number>();
    const mint = normalizeMintUrl(receiveMint);
    amounts.set(mint, (amounts.get(mint) ?? 0) + amount);
    received.set(id, amounts);
  }
  return received;
};

/** When the user paid each request id: the payment history's first successful payment naming it. */
export type PaidAtSecByRequestId = ReadonlyMap<PaymentRequestId, number>;

/** The columns of a payment history row that tell which request a payment paid. */
interface PaymentRecord {
  readonly createdAtSec: number;
  readonly detailsJson: string | null;
  readonly direction: string;
  readonly status: string;
}

/** Reads each request id's first successful outgoing payment from the payment history. */
export const paidAtSecByRequestId = (
  records: readonly PaymentRecord[],
  status: "ok" | "pending" | "declined" = "ok",
): PaidAtSecByRequestId => {
  const paid = new Map<PaymentRequestId, number>();
  for (const record of records) {
    if (record.direction !== "out" || record.status !== status) continue;
    const requestId = readRequestIdFromDetails(
      parseJsonValue(record.detailsJson),
    );
    if (requestId === null) continue;
    const id = PaymentRequestId.make(requestId);
    const earlier = paid.get(id);
    if (earlier === undefined || record.createdAtSec < earlier) {
      paid.set(id, record.createdAtSec);
    }
  }
  return paid;
};

/** What the wallet received for a request at the mints it accepts; no mints means any. */
export const receivedSatForRequest = (
  received: ReceivedSatByRequestId,
  requestId: PaymentRequestId,
  mints: readonly string[],
): number => {
  const accepted = mints.map(normalizeMintUrl);
  let sat = 0;
  for (const [mint, receivedSat] of received.get(requestId) ?? [])
    if (!accepted.length || accepted.includes(mint)) sat += receivedSat;
  return sat;
};

/** A payment POSTed to a web address that nobody confirmed; one to a contact names its message. */
export const isUnconfirmedPost = (
  record: Pick<
    TransactionRecord,
    "contactId" | "detailsJson" | "direction" | "method" | "status"
  >,
): boolean => {
  if (
    record.status !== "pending" ||
    record.direction !== "out" ||
    record.method !== "cashu_chat" ||
    record.contactId !== null
  )
    return false;
  const details = parseJsonValue(record.detailsJson);
  return !isRecord(details) || details.deliveryClientId === undefined;
};

/** What an earlier payment of a request means for paying it again. */
export type EarlierPayment =
  | { readonly _tag: "Paid" }
  /** The payee may hold its token; null while its send is not known here. */
  | {
      readonly _tag: "Unconfirmed";
      readonly operationId: StoredOperation["id"] | null;
    };

export const earlierPaymentOf = (
  request: Pick<CashuPaymentRequestMessageInfo, "requestId" | "singleUse">,
  records: readonly Pick<
    TransactionRecord,
    | "contactId"
    | "createdAtSec"
    | "detailsJson"
    | "direction"
    | "id"
    | "method"
    | "status"
  >[],
  operations: readonly Pick<StoredOperation, "id" | "status">[],
): EarlierPayment | null => {
  const { requestId } = request;
  if (requestId === null) return null;
  if (request.singleUse && paidAtSecByRequestId(records).has(requestId))
    return { _tag: "Paid" };
  for (const record of records) {
    if (
      !isUnconfirmedPost(record) ||
      readRequestIdFromDetails(parseJsonValue(record.detailsJson)) !== requestId
    )
      continue;
    const send = operations.find(
      ({ id }) => transactionIdForOperation(id) === record.id,
    );
    if (send?.status !== "returned")
      return { _tag: "Unconfirmed", operationId: send?.id ?? null };
  }
  return null;
};

/** Whether the wallet received at least the requested amount for a request, or anything for an amountless one. */
export const isRequestPaidInFull = (
  received: ReceivedSatByRequestId,
  requestId: PaymentRequestId,
  amount: number | null,
  mints: readonly string[],
): boolean => {
  const sat = receivedSatForRequest(received, requestId, mints);
  return sat > 0 && sat >= (amount ?? 0);
};

/** What History shows for a request the user made; null for every other row. */
export type TransactionRequestStatus = "declined" | "paid" | "pending" | null;

/** A request the user made is paid once `received` holds its amount, whatever single payments named it. */
export const transactionRequestStatus = (
  item: TransactionItem,
  received: ReceivedSatByRequestId,
  declinedRequestIds: ReadonlySet<string>,
): TransactionRequestStatus => {
  if (!isPaymentRequestTransaction(item)) return null;
  const requestId = readRequestIdFromDetails(item.details);
  if (requestId === null) return null;
  const id = PaymentRequestId.make(requestId);
  if (
    isRequestPaidInFull(
      received,
      id,
      item.amount,
      requestMintsFromDetails(item.details),
    )
  )
    return "paid";
  if (declinedRequestIds.has(requestId)) return "declined";
  return "pending";
};

const NONE_DECLINED: ReadonlySet<string> = new Set();

/**
 * Hides each paid request behind the receives that paid it, which are the
 * payments and carry their time. They take what they lack from the request,
 * its label only the first, so removing one label leaves the others alone.
 */
export const foldPaidRequests = (
  transactions: readonly TransactionItem[],
  received: ReceivedSatByRequestId,
): TransactionItem[] => {
  const paidById = new Map<string, TransactionItem>();
  const firstPaymentById = new Map<string, TransactionItem>();
  for (const item of transactions) {
    const requestId = readRequestIdFromDetails(item.details);
    if (
      requestId !== null &&
      item.hiddenReason === null &&
      transactionRequestStatus(item, received, NONE_DECLINED) === "paid"
    )
      paidById.set(requestId, item);
  }
  const paidBy = (item: TransactionItem): TransactionItem | undefined => {
    const request = paidById.get(readRequestIdFromDetails(item.details) ?? "");
    if (!request || item.direction !== "in" || item.hiddenReason !== null)
      return undefined;
    const mints = requestMintsFromDetails(request.details).map(
      normalizeMintUrl,
    );
    return item === request ||
      !mints.length ||
      mints.includes(normalizeMintUrl(item.mint))
      ? request
      : undefined;
  };
  // Newest first, so the last one set is the first payment.
  for (const item of transactions) {
    const request = paidBy(item);
    if (request && item !== request) firstPaymentById.set(request.id, item);
  }
  return transactions.map((item) => {
    const request = paidBy(item);
    if (!request) return item;
    if (item === request) return { ...item, hiddenReason: "paidRequest" };
    return fillFrom(item, {
      ...request,
      contactId: hasUnknownSender(item) ? null : request.contactId,
      ...(firstPaymentById.get(request.id) === item
        ? {}
        : { label: null, hiddenLabelIds: [] }),
    });
  });
};

interface RequestParts {
  /** The id and amount of a payment request message; `requestId` is null for one without `i`. */
  request: {
    amount: number | null;
    requestId: PaymentRequestId | null;
    mints: readonly string[];
  } | null;
  /** A token or payload; `requestId` is what a NUT-18 payload names, null for a bare token. */
  payment: { requestId: PaymentRequestId | null } | null;
  isDecline: boolean;
}

const requestPartsOf = boundedMemo((content: string): RequestParts => {
  const request = parseCashuPaymentRequestMessage(content);
  const payment = decodePaymentRequestPayload(content);
  return {
    request: request && {
      amount: request.amount,
      requestId: request.requestId,
      mints: request.mintsAdvisory ? [] : request.mintUrls,
    },
    payment: payment
      ? { requestId: payment.requestId }
      : extractCashuTokenFromText(content) === null
        ? null
        : { requestId: null },
    isDecline: parseLinkyPaymentRequestDeclineMessage(content) !== null,
  };
}, 5_000);

export const hasPendingPaymentFor = (
  id: PaymentRequestId,
  messages: readonly ConversationMessage[],
) =>
  messages.some(
    (message) =>
      !message.localOnly &&
      message.status === "pending" &&
      message.direction === "out" &&
      requestPartsOf(message.content).payment?.requestId === id,
  );

interface Request {
  mints: readonly string[];
  amount: number | null;
  direction: ConversationMessage["direction"];
  requestId: PaymentRequestId | null;
  rumorId: string;
}

/** Whether the user's own payment answers a request they received. */
const pays = (
  payment: ConversationMessage,
  paymentRequestId: PaymentRequestId | null,
  request: Request,
): boolean => {
  if (payment.direction !== "out" || request.direction !== "in") return false;
  if (request.requestId !== null && paymentRequestId === request.requestId) {
    return true;
  }
  // Only the payer can tell which request its reply paid, a bare token from an older Linky included.
  return (
    paymentRequestId === null &&
    trimString(payment.replyToId) === request.rumorId
  );
};

/**
 * The answered payment requests of one conversation by their rumor id; the
 * latest answer wins. The user's own payment answers a request they received
 * when its payload names the request id or it replies to the request. A
 * request the user sent is paid once `received` holds at least its amount
 * for its id, whoever paid it and in whichever conversation.
 */
export const paymentRequestAnswersByRumorId = (
  messages: readonly ConversationMessage[],
  received: ReceivedSatByRequestId,
): Map<string, PaymentRequestAnswer> => {
  const requests: Request[] = [];
  for (const message of messages) {
    const rumorId = trimString(message.rumorId);
    const { request } = requestPartsOf(message.content);
    if (rumorId && request) {
      requests.push({ ...request, direction: message.direction, rumorId });
    }
  }

  const latest = new Map<
    string,
    { atSec: number; status: PaymentRequestAnswer }
  >();
  const answer = (
    rumorId: string,
    atSec: number,
    status: PaymentRequestAnswer,
  ) => {
    const previous = latest.get(rumorId);
    if (previous && previous.atSec > atSec) return;
    latest.set(rumorId, { atSec, status });
  };

  for (const message of messages) {
    if (message.localOnly) continue;
    const { isDecline, payment } = requestPartsOf(message.content);
    const atSec = message.createdAtSec || 0;
    const replyToId = trimString(message.replyToId);
    if (isDecline && replyToId) answer(replyToId, atSec, "declined");
    if (!payment) continue;
    for (const request of requests) {
      if (pays(message, payment.requestId, request)) {
        answer(
          request.rumorId,
          atSec,
          message.status === "pending" ? "pending" : "paid",
        );
      }
    }
  }

  const answers = new Map(
    [...latest].map(([rumorId, { status }]) => [rumorId, status] as const),
  );
  for (const { amount, direction, requestId, rumorId, mints } of requests) {
    if (
      direction === "out" &&
      requestId !== null &&
      isRequestPaidInFull(received, requestId, amount, mints)
    ) {
      answers.set(rumorId, "paid");
    }
  }
  return answers;
};

/**
 * The request id an incoming payment fulfills: its payload's id, when the
 * user sent a request with that id in the payment's conversation.
 */
export const requestIdFulfilledBy = (
  payment: Pick<LocalNostrMessage, "content" | "direction">,
  conversation: readonly Pick<LocalNostrMessage, "content" | "direction">[],
): PaymentRequestId | null => {
  if (payment.direction !== "in") return null;
  const requestId = requestPartsOf(payment.content).payment?.requestId ?? null;
  if (requestId === null) return null;
  return conversation.some(
    (message) =>
      message.direction === "out" &&
      requestPartsOf(message.content).request?.requestId === requestId,
  )
    ? requestId
    : null;
};
