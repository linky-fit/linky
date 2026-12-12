import * as S from "@linky-fit/linksync";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { Effect, Option, Schema } from "effect";
import { Atom } from "effect/reactivity";
import { describeTaggedCashuError } from "../../lib/cashuStoredError";
import { createCashuTokenId } from "../../lib/cashuTokenIdentity";
import { isUnknownContactId } from "../../lib/contactIdentity";
import type * as T from "../../types/appTypes";
import { JsonValue } from "../../types/json";
import { LOCAL_PAYMENT_EVENTS_STORAGE_KEY_PREFIX } from "../../utils/constants";
import { readKvJson } from "../../utils/storage";
import { nowSeconds } from "../../utils/time";
import { getUnknownErrorMessage, isRecord } from "../../utils/unknown";
import { logApp, mapAsync2, platformAtom } from "../platform";
import { appOwnerIdAtom, transactionsRepositoryAtom } from "../session/store";
import { ownerStorageKey } from "./ownerStorage";
export const describeCashuError = (e: unknown): string =>
  describeTaggedCashuError(e) ?? getUnknownErrorMessage(e, "unknown");
export interface TxExtra {
  direction?: "in" | "out";
  unit?: string | null;
  fee?: number | null;
  contactId?: string | null;
  note?: string | null;
  details?: JsonValue | null;
}
export const txEvent = (
  transactionId: T.LoggedPaymentEventParams["transactionId"],
  amount: number,
  mint: string | null,
  method: T.PaymentMethod,
  phase: T.PaymentPhase,
  extra: TxExtra = {},
): T.LoggedPaymentEventParams => ({
  direction: "out",
  status: "ok",
  unit: "sat",
  fee: null,
  error: null,
  contactId: null,
  note: null,
  ...extra,
  transactionId,
  amount,
  mint,
  method,
  phase,
});
type TxPayload = {
  -readonly [K in keyof Omit<
    S.TransactionInsert,
    "id"
  >]: S.TransactionInsert[K];
};
interface TxEventLike {
  amount?: number | null;
  contactId?: string | null;
  createdAtSec?: number | null;
  details?: JsonValue | null;
  direction: "in" | "out";
  error?: string | null;
  fee?: number | null;
  method?: string | null;
  mint?: string | null;
  note?: string | null;
  phase?: string | null;
  status: string;
  unit?: string | null;
}
// removal gate in linky-core/src/react/migrations/AGENTS.md
const LEGACY_SUFFIX = ".migratedToEvolu.v2";
const DETAIL_KEYS = [
  "requestId",
  "lightningAddress",
  "lightningInvoice",
  "lightningPreimage",
  "meltQuoteId",
  "lnurlSuccessMessage",
  "lnurlSuccessUrl",
  "lnurlSuccessUrlDescription",
  "recurringPaymentId",
] as const;
const ne = (v: string, max?: number) =>
  v.length > 0 && (max === undefined || v.length <= max) ? v : undefined;
const posInt = (v: unknown) =>
  typeof v === "number" && v > 0 ? Math.floor(v) : undefined;
const strAt = (r: Record<string, unknown>, k: string) =>
  typeof r[k] === "string" ? r[k].trim() || null : null;
const compactDetails = (v: JsonValue | null | undefined): string | null => {
  if (!isRecord(v)) return null;
  const out: Record<string, JsonValue> = {};
  for (const k of DETAIL_KEYS) {
    const s = strAt(v, k);
    if (s) out[k] = s;
  }
  const due = v.recurringDueAtSec;
  if (typeof due === "number" && Number.isInteger(due) && due > 0)
    out.recurringDueAtSec = due;
  if (Array.isArray(v.usedInputTokens)) {
    const used = v.usedInputTokens.flatMap((t) =>
      typeof t === "string" && t.trim() ? [createCashuTokenId(t.trim())] : [],
    );
    if (used.length > 0) out.usedTokenIds = used;
  }
  const gained = [strAt(v, "gainedToken"), strAt(v, "acceptedToken")]
    .filter((t): t is string => t !== null)
    .map(createCashuTokenId);
  if (gained.length > 0) out.gainedTokenIds = [...new Set(gained)];
  const issued = strAt(v, "issuedToken");
  if (issued) out.issuedTokenId = createCashuTokenId(issued);
  if (Object.keys(out).length === 0) return null;
  try {
    const j = JSON.stringify(out);
    return j && j !== "null" ? j : null;
  } catch {
    return null;
  }
};
const isLegacyEvent = (v: unknown): v is T.LocalPaymentEvent =>
  isRecord(v) &&
  (v.direction === "in" || v.direction === "out") &&
  (v.status === "ok" || v.status === "error" || v.status === "declined") &&
  Number.isFinite(Number(v.createdAtSec)) &&
  Number(v.createdAtSec) > 0;
export const buildTransactionInsertPayload = ({
  createdAtSec,
  event: e,
}: {
  createdAtSec: number;
  event: TxEventLike;
}): TxPayload => {
  const errLow = (e.error ?? "").toLowerCase();
  const base =
    e.status === "ok" || e.status === "declined"
      ? e.status
      : errLow.includes("insufficient") || errLow.includes("invalid amount")
        ? "declined"
        : "error";
  const phase = (e.phase ?? "").trim();
  const rawMethod = (e.method ?? "").trim();
  const status =
    base === "ok" && (phase === "publish" || phase === "melt")
      ? "pending"
      : base;
  const out: TxPayload = { createdAtSec, direction: e.direction, status };
  const rawCid = (e.contactId ?? "").trim();
  const pCid = isUnknownContactId(rawCid)
    ? null
    : S.ContactId.fromUnknown(rawCid);
  if (pCid && pCid.ok) out.contactId = pCid.value;
  const amount = posInt(e.amount);
  if (amount !== undefined) out.amount = amount;
  // Omit fee=0: `transaction.fee` is `nullOr(PositiveInt)` and invalid mutations drop the Evolu batch.
  const fee = posInt(e.fee);
  if (fee !== undefined) out.fee = fee;
  const method = ne(
    rawMethod === "unknown" && phase === "swap" ? "cashu_emit" : rawMethod,
    100,
  );
  if (method) out.method = method;
  const mint = ne((e.mint ?? "").trim(), 1000);
  if (mint) out.mint = mint;
  const unit = ne((e.unit ?? "").trim(), 100);
  if (unit) out.unit = unit;
  const error = ne((e.error ?? "").trim().slice(0, 1000), 1000);
  if (error) out.error = error;
  const note = ne((e.note ?? "").trim().slice(0, 1000), 1000);
  if (note) out.note = note;
  const detailsJson = ne(compactDetails(e.details) ?? "");
  if (detailsJson) out.detailsJson = detailsJson;
  return out;
};
const decDetails = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, JsonValue)),
);
const readDetails = (j: string | null | undefined) =>
  j ? Option.getOrElse(decDetails(j), () => ({})) : {};
const mergeWrite = (
  cur: S.TransactionStoredRow,
  p: TxPayload,
): S.TransactionPatch => {
  const { detailsJson, status, ...cols } = p;
  return {
    ...cols,
    createdAtSec: cur.createdAtSec ?? cols.createdAtSec,
    ...(cur.status === "ok" ? {} : { status }),
    ...(detailsJson === undefined
      ? {}
      : {
          detailsJson: JSON.stringify({
            ...readDetails(cur.detailsJson),
            ...readDetails(detailsJson),
          }),
        }),
  };
};
export const logPayStep = (step: string, data?: T.PaymentLogData): void =>
  logApp(
    "pay.step",
    `Contact payment: ${step}`,
    { step, ...data },
    {
      ...(typeof data?.clientId === "string" ? { client: data.clientId } : {}),
      ...(typeof data?.messageId === "string"
        ? { message: data.messageId }
        : {}),
    },
  );
export interface PaymentLog {
  readonly logPaymentEvent: (e: T.LoggedPaymentEventParams) => void;
  readonly writePaymentRow: (e: T.LoggedPaymentEventParams) => Promise<boolean>;
  readonly migrateLegacyPaymentEvents: () => void;
}
export const makePaymentLog = ({
  kv,
  ownerId,
  transactions,
}: Readonly<{
  kv: KeyValueStorage;
  ownerId: string;
  transactions: Pick<S.TransactionsRepository, "byId" | "insert" | "update">;
}>): PaymentLog => {
  const insertTx = (id: S.TransactionId, payload: TxPayload) =>
    Effect.runPromise(
      Effect.flatMap(transactions.byId(id), (cur) =>
        cur === null
          ? transactions.insert({ id, ...payload })
          : transactions.update(id, mergeWrite(cur, payload)),
      ),
    ).then(
      () => true,
      (e: unknown) => (
        console.warn("[linky][transactions] insert failed", e),
        false
      ),
    );
  let migrated = false;
  const writePaymentRow = async (event: T.LoggedPaymentEventParams) => {
    try {
      return await insertTx(
        event.transactionId,
        buildTransactionInsertPayload({
          createdAtSec: nowSeconds(),
          event: { ...event, contactId: event.contactId || null },
        }),
      );
    } catch (e) {
      console.warn("[linky][transactions] payment log failed", e);
      return false;
    }
  };
  return {
    logPaymentEvent: (e) => void writePaymentRow(e),
    writePaymentRow,
    migrateLegacyPaymentEvents: () => {
      if (migrated) return;
      migrated = true;
      const key = ownerStorageKey(
        LOCAL_PAYMENT_EVENTS_STORAGE_KEY_PREFIX,
        ownerId,
      );
      const doneKey = `${key}${LEGACY_SUFFIX}`;
      if (kv.getItem(doneKey) === "1") return;
      for (const item of readKvJson(kv, key, Schema.Array(Schema.Unknown), []))
        if (isLegacyEvent(item))
          void insertTx(
            S.createId<"Transaction">(),
            buildTransactionInsertPayload({
              createdAtSec: Math.trunc(item.createdAtSec),
              event: item,
            }),
          );
      kv.setItem(doneKey, "1");
    },
  };
};
export const paymentLogAtom = Atom.keepAlive(
  mapAsync2(
    appOwnerIdAtom,
    transactionsRepositoryAtom,
    (ownerId, transactions, get) =>
      makePaymentLog({ kv: get(platformAtom).kv, ownerId, transactions }),
  ),
);
