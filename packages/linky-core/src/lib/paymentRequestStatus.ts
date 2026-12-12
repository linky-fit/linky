import * as PR from "@linky-fit/linkshu/payment-request";
import type { LocalNostrMessage } from "../types/appTypes";
import { boundedMemo } from "../utils/boundedMemo";
import { trimString as tr } from "../utils/validation";
import * as PRM from "./paymentRequestMessage";
import { extractCashuTokenFromText as hasTok } from "./tokenText";
import * as TH from "./transactionHistory";
type Answer = "declined" | "paid";
export type PaymentRequestStatus = Answer | "requested";
export type ReceivedSatByRequestId = ReadonlyMap<PR.PaymentRequestId, number>;
export type PaidAtSecByRequestId = ReadonlyMap<PR.PaymentRequestId, number>;
export type TransactionRequestStatus = "declined" | "paid" | "pending" | null;
type ConvMsg = Pick<
  LocalNostrMessage,
  "content" | "createdAtSec" | "direction" | "replyToId" | "rumorId"
>;
export const receivedSatByRequestId = (
  records: readonly {
    readonly amount: number | null;
    readonly detailsJson: string | null;
    readonly direction: string;
    readonly method: string | null;
    readonly status: string;
    readonly unit: string | null;
  }[],
): ReceivedSatByRequestId => {
  const m = new Map<PR.PaymentRequestId, number>();
  for (const r of records) {
    if (
      r.direction !== "in" ||
      r.status !== "ok" ||
      r.method !== "cashu_receive" ||
      r.unit !== "sat" ||
      r.amount === null
    )
      continue;
    const req = TH.readRequestIdFromDetails(TH.parseJsonValue(r.detailsJson));
    if (req === null) continue;
    const id = PR.PaymentRequestId.make(req);
    m.set(id, (m.get(id) ?? 0) + r.amount);
  }
  return m;
};
export const paidAtSecByRequestId = (
  records: readonly {
    readonly createdAtSec: number;
    readonly detailsJson: string | null;
    readonly direction: string;
    readonly status: string;
  }[],
): PaidAtSecByRequestId => {
  const m = new Map<PR.PaymentRequestId, number>();
  for (const r of records) {
    if (r.direction !== "out" || r.status !== "ok") continue;
    const req = TH.readRequestIdFromDetails(TH.parseJsonValue(r.detailsJson));
    if (req === null) continue;
    const id = PR.PaymentRequestId.make(req);
    const prev = m.get(id);
    if (prev === undefined || r.createdAtSec < prev) m.set(id, r.createdAtSec);
  }
  return m;
};
export const isRequestPaidInFull = (
  rec: ReceivedSatByRequestId,
  id: PR.PaymentRequestId,
  amount: number | null,
): boolean => {
  const sat = rec.get(id) ?? 0;
  return sat > 0 && sat >= (amount ?? 0);
};
export const transactionRequestStatus = (
  item: TH.TransactionItem,
  rec: ReceivedSatByRequestId,
  declined: ReadonlySet<string>,
): TransactionRequestStatus => {
  if (!TH.isPaymentRequestTransaction(item)) return null;
  const id = TH.readRequestIdFromDetails(item.details);
  if (id === null) return null;
  if (isRequestPaidInFull(rec, PR.PaymentRequestId.make(id), item.amount))
    return "paid";
  return declined.has(id) ? "declined" : "pending";
};
const partsOf = boundedMemo((c: string) => {
  const req = PRM.parseCashuPaymentRequestMessage(c);
  const pay = PR.decodePaymentRequestPayload(c);
  return {
    request: req && { amount: req.amount, requestId: req.requestId },
    payment: pay
      ? { requestId: pay.requestId }
      : hasTok(c) === null
        ? null
        : { requestId: null },
    isDecline: PRM.parseLinkyPaymentRequestDeclineMessage(c) !== null,
  };
}, 5_000);
export const paymentRequestAnswersByRumorId = (
  msgs: readonly ConvMsg[],
  rec: ReceivedSatByRequestId,
): Map<string, Answer> => {
  const reqs: {
    amount: number | null;
    direction: ConvMsg["direction"];
    requestId: PR.PaymentRequestId | null;
    rumorId: string;
  }[] = [];
  for (const m of msgs) {
    const rid = tr(m.rumorId);
    const { request } = partsOf(m.content);
    if (rid && request)
      reqs.push({ ...request, direction: m.direction, rumorId: rid });
  }
  const latest = new Map<string, { at: number; st: Answer }>();
  const ans = (rid: string, at: number, st: Answer) => {
    const p = latest.get(rid);
    if (!p || p.at <= at) latest.set(rid, { at, st });
  };
  for (const m of msgs) {
    const { isDecline, payment } = partsOf(m.content);
    const at = m.createdAtSec || 0;
    const rTo = tr(m.replyToId);
    if (isDecline && rTo) ans(rTo, at, "declined");
    if (!payment || m.direction !== "out") continue;
    for (const r of reqs) {
      if (r.direction !== "in") continue;
      if (
        (r.requestId !== null && payment.requestId === r.requestId) ||
        rTo === r.rumorId
      )
        ans(r.rumorId, at, "paid");
    }
  }
  const out = new Map([...latest].map(([id, { st }]) => [id, st] as const));
  for (const r of reqs)
    if (
      r.direction === "out" &&
      r.requestId !== null &&
      isRequestPaidInFull(rec, r.requestId, r.amount)
    )
      out.set(r.rumorId, "paid");
  return out;
};
export const requestIdFulfilledBy = (
  pay: Pick<LocalNostrMessage, "content" | "direction">,
  conv: readonly Pick<LocalNostrMessage, "content" | "direction">[],
): PR.PaymentRequestId | null => {
  if (pay.direction !== "in") return null;
  const id = partsOf(pay.content).payment?.requestId ?? null;
  return id !== null &&
    conv.some(
      (m) =>
        m.direction === "out" && partsOf(m.content).request?.requestId === id,
    )
    ? id
    : null;
};
