import * as LSH from "@linky-fit/linkshu";
import * as LS from "@linky-fit/linksync";
import { Option, Schema } from "effect";
import type { I18nKey } from "../i18n/index";
import { JsonValue } from "../types/json";
import { boundedMemo } from "../utils/boundedMemo";
import { isRecord } from "../utils/unknown";
import { asNonEmptyString as ne } from "../utils/validation";
import { createCashuTokenId as tokId } from "./cashuTokenIdentity";
import * as PRM from "./paymentRequestMessage";
const dec = Schema.decodeUnknownOption(Schema.fromJsonString(JsonValue));
const memo = boundedMemo((v: string) => Option.getOrNull(dec(v)), 5_000);
export const parseJsonValue = (v: string | null): JsonValue | null =>
  v ? memo(v) : null;
export const readJsonRecord = (
  v: JsonValue | null,
): Record<string, JsonValue> | null => (v !== null && isRecord(v) ? v : null);
export const readStringArrayFromJson = (
  v: JsonValue | null | undefined,
): string[] =>
  Array.isArray(v) ? v.map(ne).filter((e): e is string => e !== null) : [];
export const readRequestIdFromDetails = (d: JsonValue | null): string | null =>
  ne(readJsonRecord(d)?.requestId);
const usedIds = (d: JsonValue | null) => {
  const r = readJsonRecord(d);
  const a = readStringArrayFromJson(r?.usedTokenIds);
  const b = readStringArrayFromJson(r?.usedInputTokens).map(tokId);
  return [...new Set([...a, ...b])];
};
const issuedId = (d: JsonValue | null) => {
  const r = readJsonRecord(d);
  const l = ne(r?.issuedToken);
  return ne(r?.issuedTokenId) ?? (l ? tokId(l) : null);
};
const mergeD = (a: JsonValue | null, b: JsonValue | null): JsonValue | null => {
  const ra = readJsonRecord(a);
  const rb = readJsonRecord(b);
  return ra || rb ? { ...(ra ?? {}), ...(rb ?? {}) } : null;
};
export const transactionTitleKey = (x: {
  category: LS.TransactionCategory;
  direction: LS.TransactionDirection;
  method: string | null;
}): I18nKey => {
  if (x.category === "lightning") {
    const ln = x.method === "lightning_address";
    if (x.direction === "in")
      return ln ? "transactionTopupLnAddress" : "transactionTopupInvoice";
    return ln
      ? "transactionPaidLightningAddress"
      : "transactionPaidLightningInvoice";
  }
  if (x.category === "contacts")
    return x.direction === "in"
      ? "transactionReceivedFromContact"
      : "transactionSentToContact";
  if (x.method === "cashu_receive") return "transactionCashuInserted";
  return x.method === "cashu_restore"
    ? "transactionCashuRestored"
    : "transactionCashuIssued";
};
export const isPaymentRequestTransaction = (x: {
  details: JsonValue | null;
  direction: LS.TransactionDirection;
  method: string | null;
}): boolean =>
  x.direction === "in" &&
  x.method === "cashu_chat" &&
  readRequestIdFromDetails(x.details) !== null;
const settled = (op: LSH.StoredOperation): LS.TransactionStatus | null => {
  if (op.kind === "send" || op.kind === "receive") return null;
  if (op.status === "paid" || op.status === "done") return "ok";
  return op.status === "unpaid" || op.status === "failed" ? "error" : null;
};
const RANK: Record<LS.TransactionStatus, number> = {
  ok: 0,
  pending: 1,
  declined: 2,
  error: 2,
};
export interface TransactionItem {
  amount: number | null;
  category: LS.TransactionCategory;
  contactId: string | null;
  createdAtSec: number;
  details: JsonValue | null;
  direction: LS.TransactionDirection;
  error: string | null;
  fee: number | null;
  hiddenReason: "duplicate" | null;
  id: string;
  isReturned: boolean;
  method: string | null;
  mint: string | null;
  note: string | null;
  pendingLabel: string | null;
  status: LS.TransactionStatus;
  unit: string | null;
}
const mapItem = (
  r: LS.TransactionRecord,
  op: LSH.StoredOperation | null,
  details: JsonValue | null,
): TransactionItem => {
  const note = ne(r.note);
  const st =
    r.status === "pending" ? ((op && settled(op)) ?? "pending") : r.status;
  return {
    amount: r.amount,
    category: r.category,
    contactId: r.contactId,
    createdAtSec: r.createdAtSec,
    details,
    direction: r.direction,
    error: ne(r.error),
    fee: r.fee,
    hiddenReason: null,
    id: r.id,
    isReturned: op?.kind === "send" && op.status === "returned",
    method: ne(r.method),
    mint: ne(r.mint),
    note:
      r.category === "lightning" ? LSH.formatLightningDescription(note) : note,
    pendingLabel: ne(r.pendingLabel),
    status: st,
    unit: ne(r.unit),
  };
};
const better = (a: TransactionItem, b: TransactionItem) =>
  RANK[a.status] !== RANK[b.status]
    ? RANK[a.status] < RANK[b.status]
    : (a.contactId === null) !== (b.contactId === null)
      ? a.contactId !== null
      : a.createdAtSec < b.createdAtSec;
export const buildTransactionHistory = (
  records: readonly LS.TransactionRecord[],
  ops: readonly LSH.StoredOperation[],
): { transactions: TransactionItem[] } => {
  const byTx = new Map<string, LSH.StoredOperation>();
  const byLeg = new Map<string, LSH.StoredOperation>();
  for (const op of ops) {
    byTx.set(LS.transactionIdForOperation(op.id), op);
    if (op.kind === "melt" && op.quoteId)
      byLeg.set(`q:${op.mint}|${op.quoteId}`, op);
    if (op.kind === "send" && op.tokenText)
      byLeg.set(`t:${tokId(op.tokenText)}`, op);
    if (op.kind === "melt" && op.invoice) byLeg.set(`i:out:${op.invoice}`, op);
    if (op.kind === "topup" && op.invoice) byLeg.set(`i:in:${op.invoice}`, op);
  }
  const opFor = (r: LS.TransactionRecord, d: JsonValue | null) => {
    const direct = byTx.get(r.id);
    if (direct) return direct;
    const rec = readJsonRecord(d);
    const mq = ne(rec?.meltQuoteId);
    const inv = ne(rec?.lightningInvoice);
    const ks = [
      mq && r.mint ? `q:${r.mint}|${mq}` : "",
      ...[issuedId(d), ...usedIds(d)].map((t) => (t ? `t:${t}` : "")),
      inv ? `i:${r.direction}:${inv}` : "",
    ];
    for (const k of ks) {
      const h = k ? byLeg.get(k) : undefined;
      if (h) return h;
    }
    return null;
  };
  const evKey = new Map<string, string>();
  const items = records
    .map((r) => {
      const details = parseJsonValue(r.detailsJson);
      const op = opFor(r, details);
      const g = readStringArrayFromJson(
        readJsonRecord(details)?.gainedTokenIds,
      )[0];
      const k = g ? `g:${g}` : op ? `o:${op.id}` : "";
      if (k) evKey.set(r.id, k);
      return mapItem(r, op, details);
    })
    .sort(
      (a, b) =>
        b.createdAtSec - a.createdAtSec ||
        (b.id < a.id ? -1 : b.id > a.id ? 1 : 0),
    );
  const req = new Map<string, TransactionItem>();
  const ful = new Map<string, TransactionItem>();
  const emit = new Map<string, TransactionItem>();
  const sp = new Map<string, TransactionItem>();
  for (const x of items) {
    const rid = readRequestIdFromDetails(x.details);
    if (rid) {
      if (isPaymentRequestTransaction(x)) {
        if (!req.has(rid)) req.set(rid, x);
      } else if (x.status === "ok" && !ful.has(rid)) ful.set(rid, x);
    }
    if (x.status !== "ok") continue;
    const iss = issuedId(x.details);
    if (iss && !emit.has(iss)) emit.set(iss, x);
    for (const t of usedIds(x.details)) if (!sp.has(t)) sp.set(t, x);
  }
  const folded = items.filter((x) => {
    const rid = readRequestIdFromDetails(x.details);
    if (rid) {
      if (isPaymentRequestTransaction(x)) return req.get(rid)?.id === x.id;
      if (req.has(rid)) return false;
      if (x.status === "ok") return ful.get(rid)?.id === x.id;
    }
    const iss = issuedId(x.details);
    return !iss || !sp.has(iss);
  });
  const best = new Map<string, TransactionItem>();
  for (const x of folded) {
    const k = evKey.get(x.id);
    if (!k) continue;
    const cur = best.get(k);
    if (!cur || better(x, cur)) best.set(k, x);
  }
  return {
    transactions: folded.map((x): TransactionItem => {
      const k = evKey.get(x.id);
      let out: TransactionItem =
        k && best.get(k) !== x ? { ...x, hiddenReason: "duplicate" } : x;
      for (const t of usedIds(out.details)) {
        const em = emit.get(t);
        if (em && em.id !== out.id) {
          out = { ...out, details: mergeD(out.details, em.details) };
          break;
        }
      }
      const rid = readRequestIdFromDetails(x.details);
      const f =
        rid && isPaymentRequestTransaction(x) ? ful.get(rid) : undefined;
      return f ? { ...out, details: mergeD(out.details, f.details) } : out;
    }),
  };
};
export const deriveDeclinedRequestIds = (
  rows: readonly Pick<
    LS.MessageRecord,
    "content" | "rumorId" | "createdAtSec"
  >[],
): Set<string> => {
  const byR = new Map<string, string>();
  for (const r of rows) {
    const c = r.content ?? "";
    const rid = /creq[ab]/i.test(c) ? ne(r.rumorId) : null;
    const req = rid
      ? (PRM.parseCashuPaymentRequestMessage(c)?.requestId ?? "").trim()
      : "";
    if (rid && req) byR.set(rid, req);
  }
  const out = new Set<string>();
  if (!byR.size) return out;
  for (const r of rows) {
    const c = r.content ?? "";
    if (!c.includes("linky:req-decline:v1")) continue;
    const rid = (
      PRM.parseLinkyPaymentRequestDeclineMessage(c)?.requestRumorId ?? ""
    ).trim();
    const req = rid ? byR.get(rid) : undefined;
    if (req) out.add(req);
  }
  return out;
};
export const readRepeatablePayment = (
  x: TransactionItem,
  byId: ReadonlyMap<string, { lnAddress: string | null; npub: string | null }>,
): { amountSat: number; contactId: string } | null => {
  const okM = x.method === "cashu_chat" || x.method === "lightning_address";
  if (x.direction !== "out" || x.status !== "ok" || x.amount === null || !okM)
    return null;
  if ((x.unit && x.unit !== "sat") || !x.contactId) return null;
  const c = byId.get(x.contactId);
  return c && (c.npub || c.lnAddress)
    ? { amountSat: x.amount, contactId: x.contactId }
    : null;
};
