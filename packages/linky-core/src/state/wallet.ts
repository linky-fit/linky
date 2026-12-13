import * as L from "@linky-fit/linkshu";
import type { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import * as N from "@linky-fit/linkstr";
import { AppData, AppDataQuery } from "@linky-fit/linkstr";
import * as Links from "@linky-fit/linkstr-react";
import * as S from "@linky-fit/linksync";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import {
  ONCHAIN_CONFIG_IDENTIFIER,
  type OnchainConfig,
} from "@linky-fit/onchain-transfer";
import {
  readRecurringPaymentOrder,
  type RecurringPaymentOrder,
} from "@linky-fit/recurring-payment";
import {
  Array as Arr,
  Cause,
  Effect,
  Exit,
  Option,
  Order,
  Predicate,
  Result,
  Schema,
  Stream,
} from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { getInspectorEmissionEnabled, reportInspectorRows } from "../inspector";
import { isUnknownContactId, normalizePubkeyHex } from "../lib/contacts";
import { NO_WRITE, runWrite } from "../lib/misc";
import * as H from "../lib/wallet";
import type { KeyValuePort, LifecyclePort, NpubCashServers } from "../platform";
import * as C from "../utils";
import { contactRowsAtom } from "./contacts";
import * as LC from "./linkshu";
import {
  type LinkshuCommands,
  linkshuCommandsAtom,
  makeWalletOps,
  runExclusiveOrBusy,
  type RunQueuedTask,
  WalletOpQueue,
  walletOpRunningAtom,
  type WalletOps,
  walletOpsAtom,
  walletReadModelAtom,
} from "./linkshu";
import * as Msg from "./messages";
import * as St from "./session";
import { armAtoms, ownerCommandsAtom } from "./shell";

export {
  makeWalletOps,
  runExclusiveOrBusy,
  type RunQueuedTask,
  WalletOpQueue,
  walletOpRunningAtom,
  type WalletOps,
  walletOpsAtom,
};
type Ro<A> = Readonly<A>;
const K = St.keep;
const KR = St.keepRead;
const normM = C.normalizeMintUrl;
const opTx = S.transactionIdForOperation;
const quoteTx = S.transactionIdForQuote;
const isOk = Result.isSuccess;
const isFail = Result.isFailure;
const isTag = Predicate.isTagged;
const nonEmpty = Arr.isReadonlyArrayNonEmpty;
const errOf = (e: unknown): string =>
  C.describeTaggedCashuError(e) ?? St.errMsg(e);
const isUnr = (e: unknown) => isTag(e, "MintUnreachable");
const isUnrRes = <A>(r: Result.Result<A, unknown>) =>
  isFail(r) && isUnr(r.failure);
const catchF = <A, E>(p: Promise<Result.Result<A, E>>) =>
  p.catch((e: unknown) => Result.fail<E | unknown>(e));
const visBal = async (
  ls: Pick<LinkshuCommands, "readWalletBalances">,
  allowTest: boolean,
) => H.visibleWalletBalances(await ls.readWalletBalances(), allowTest);
const rankMints = (cur: L.WalletBalances, def: string | null, amount: number) =>
  L.rankSendMints({
    balances: cur.perMint,
    isPreferredMint: H.isSpellingOf(def),
    amount,
  });
const ownKey = (p: string, id: string) => `${p}.${id}`;
export const bankPaymentPayloadAtom = K<string | null>(null);
export const bankPaymentEditsAtom = K<H.BankPaymentEdits | null>(null);
export const payAmountAtom = K("");
export const contactPaymentIntentAtom = K<"pay" | "request">("pay");
export const contactPayMethodAtom = K<"cashu" | "lightning" | null>(null);
export const lnAddressPayAtom = K<{
  readonly amount: string;
  readonly note: string;
  readonly contactId: S.ContactId | null;
}>({ amount: "", note: "", contactId: null });
export const lnAddressPayTargetAtom = K<string | null>(null);
export const lnInvoicePayTargetAtom = K<string | null>(null);
export const ownerStorageAtom = KR((get) =>
  AsyncResult.map(get(St.appOwnerIdAtom), (ownerId) => {
    const { kv } = get(St.platformAtom);
    const key = (p: string) => ownKey(p, ownerId);
    const seenKey = key(C.CASHU_SEEN_MINTS_STORAGE_KEY);
    const readSeenMints = () =>
      C.readKvJson(kv, seenKey, Schema.Array(Schema.String), [])
        .map(normM)
        .filter(Boolean);
    return {
      key,
      readSeenMints,
      rememberSeenMint: (u: string | null | undefined) => {
        const m = normM(u);
        const seen = new Set(readSeenMints());
        if (!m || seen.has(m)) return;
        C.writeKvJson(kv, seenKey, [...seen.add(m)].slice(0, 50));
      },
    };
  }),
);
export interface DefaultMintChoice {
  readonly mint: string | null;
  readonly chosen: boolean;
}
const overrideRevAtom = K(0);
const npubCashSuggestionAtom = K<string | null>(null);
const ovKey = (id: string) =>
  ownKey(C.CASHU_DEFAULT_MINT_OVERRIDE_STORAGE_KEY, id);
const readOv = (kv: KeyValueStorage, id: string) =>
  normM(kv.getItem(ovKey(id))) || null;
export const defaultMintChoiceAtom = Atom.readable((get): DefaultMintChoice => {
  get(overrideRevAtom);
  const id = St.asyncVal(get(St.appOwnerIdAtom));
  const ov = id === null ? null : readOv(get(St.platformAtom).kv, id);
  return ov === null
    ? { mint: get(npubCashSuggestionAtom), chosen: false }
    : { mint: ov, chosen: true };
});
export const defaultMintAtom = Atom.readable((get) =>
  C.effectiveDefaultMintUrl(
    get(defaultMintChoiceAtom).mint,
    get(St.allowTestMintsAtom),
    get(St.platformAtom).config.mainMintUrl,
  ),
);
export const defaultMintCommandsAtom = St.mapAsync2(
  St.appOwnerIdAtom,
  St.settingsRepositoryAtom,
  (ownerId, settings, get) => {
    const { kv, config } = get(St.platformAtom);
    const reg = get.registry;
    const writeOv = (m: string) => (
      kv.setItem(ovKey(ownerId), m),
      reg.update(overrideRevAtom, (r) => r + 1)
    );
    const setDefaultMint = async (mint: string) => {
      const m = normM(mint);
      if (!m) return NO_WRITE;
      writeOv(m);
      St.logApp(
        "settings.defaultMint",
        `Default mint set to ${C.formatMintHost(m)}`,
        { mint: m },
      );
      const synced = await Effect.runPromise(settings.get("defaultMint"));
      return normM(synced ?? "") === m
        ? NO_WRITE
        : runWrite(settings.set("defaultMint", m));
    };
    return {
      setDefaultMint,
      adoptSyncedDefaultMint: (synced: string | null) => {
        const m = normM(synced ?? "");
        if (m && readOv(kv, ownerId) !== m) writeOv(m);
      },
      suggestDefaultMint: (m: string) =>
        reg.set(npubCashSuggestionAtom, normM(m) || null),
      seedOnboardingDefaultMint: () => {
        const k = C.CASHU_ONBOARDING_SET_MAIN_MINT_STORAGE_KEY;
        if (kv.getItem(k) !== "1") return NO_WRITE;
        kv.removeItem(k);
        return readOv(kv, ownerId) === null
          ? setDefaultMint(config.mainMintUrl)
          : NO_WRITE;
      },
    };
  },
);
const NO_MSGS: readonly S.MessageRecord[] = [];
const NO_OPS: readonly L.StoredOperation[] = [];
export const transactionRecordsAtom = St.liveTableAtom(
  St.transactionsRepositoryAtom,
  "transactions",
);
export const recurringPaymentRecordsAtom = St.liveTableAtom(
  St.recurringPaymentsRepositoryAtom,
);
export const onchainTransferRecordsAtom = St.liveTableAtom(
  St.onchainTransfersRepositoryAtom,
);
export const walletOperationsAtom = KR((get) => {
  const next = St.asyncVal(get(walletReadModelAtom))?.operations ?? NO_OPS;
  const prev = St.selfOf<readonly L.StoredOperation[]>(get);
  return prev !== undefined && C.sameItems(prev, next) ? prev : next;
});
export const receivedSatByRequestIdAtom = KR((get) =>
  H.receivedSatByRequestId(get(transactionRecordsAtom)),
);
export const declinedRequestIdsAtom = KR((get) =>
  C.keepUnchangedSet(
    St.selfOf<ReadonlySet<string>>(get),
    H.deriveDeclinedRequestIds(get(Msg.messageRowsAtom) ?? NO_MSGS),
  ),
);
export const allTransactionsAtom = KR(
  (get) =>
    H.buildTransactionHistory(
      get(transactionRecordsAtom),
      get(walletOperationsAtom),
    ).transactions,
);
export const transactionsByIdAtom = KR(
  (get) => new Map(get(allTransactionsAtom).map((t) => [t.id, t])),
);
export const tokenByReferenceIdAtom = KR((get) => {
  const m = new Map<string, string>();
  for (const op of get(walletOperationsAtom))
    if (op.tokenText !== null)
      m.set(H.createCashuTokenId(op.tokenText), op.tokenText);
  return m;
});
type Summary = {
  id: string;
  lnAddress: string | null;
  name: string | null;
  npub: string | null;
};
const score = (c: Summary) =>
  (c.name ? 4 : 0) + (c.npub ? 2 : 0) + (c.lnAddress ? 1 : 0);
export const historyContactsByIdAtom = KR((get) => {
  const byId = new Map<string, Summary>();
  for (const r of get(contactRowsAtom)) {
    const id = C.asNonEmptyString(r.id);
    if (!id) continue;
    const next: Summary = {
      id,
      lnAddress: C.asNonEmptyString(r.lnAddress),
      name: C.asNonEmptyString(r.name),
      npub: C.asNonEmptyString(r.npub),
    };
    const cur = byId.get(id);
    if (!cur || score(next) >= score(cur)) byId.set(id, next);
  }
  return byId;
});
const OptVal = Schema.optional(
  Schema.NullOr(Schema.Union([Schema.String, Schema.Number, Schema.Boolean])),
);
const OptStr = Schema.optional(Schema.NullOr(Schema.String));
const OptNum = Schema.optional(Schema.NullOr(Schema.Number));
const isStoredRow = Schema.is(
  Schema.Struct({
    feesJson: OptStr,
    firstSeenAtSec: OptNum,
    id: Schema.String,
    infoJson: OptStr,
    isDeleted: OptVal,
    lastCheckedAtSec: OptNum,
    lastSeenAtSec: OptNum,
    supportsMpp: OptVal,
    url: Schema.String,
  }),
);
const mKey = (id: string) => ownKey(C.LOCAL_MINT_INFO_STORAGE_KEY_PREFIX, id);
type OwnedRows = Ro<{ ownerId: string | null; rows: C.LocalMintInfoRow[] }>;
const ownedRowsAtom = Atom.keepAlive(
  Atom.writable(
    (get): OwnedRows => {
      const ownerId = St.asyncVal(get(St.appOwnerIdAtom));
      const cur = St.selfOf<OwnedRows>(get);
      if (cur !== undefined && cur.ownerId === ownerId) return cur;
      const rows =
        ownerId === null
          ? []
          : C.readKvJson(
              get(St.platformAtom).kv,
              mKey(ownerId),
              Schema.Array(Schema.Unknown),
              [],
            )
              .filter(isStoredRow)
              .map(H.repairStoredMintInfoRow);
      return { ownerId, rows };
    },
    (ctx, rows: C.LocalMintInfoRow[]) => {
      const { ownerId } = ctx.get(ownedRowsAtom);
      if (ownerId === null) return;
      C.writeKvJson(ctx.get(St.platformAtom).kv, mKey(ownerId), rows);
      ctx.setSelf({ ownerId, rows });
    },
  ),
);
export const mintInfoRowsAtom = Atom.writable(
  (get) => get(ownedRowsAtom).rows,
  (ctx, rows: C.LocalMintInfoRow[]) => ctx.set(ownedRowsAtom, rows),
);
export const mintInfoByUrlAtom = Atom.readable((get) =>
  H.getMintInfoByUrlMap(get(mintInfoRowsAtom)),
);
export const mintInfoDedupedAtom = Atom.readable((get) =>
  H.getMintInfoDedupedRows(
    H.getActiveMintInfoRows(get(mintInfoRowsAtom)),
    get(defaultMintAtom),
    get(St.platformAtom).config.mainMintUrl,
  ),
);
export const mintRuntimeAtom = K<
  Ro<Record<string, Ro<{ lastCheckedAtSec: number; latencyMs: number | null }>>>
>({});
export const failedMintIconUrlsAtom = K<ReadonlySet<string>>(new Set());
export const mintInfoRefreshesAtom = KR(() => ({
  inFlight: new Set<string>(),
  lastSuccessfulAtSec: new Map<string, number>(),
}));
export const isMintDeleted = (
  rows: readonly C.LocalMintInfoRow[],
  url: string,
) => {
  const m = normM(url);
  return (
    Boolean(m) && rows.some((r) => normM(r.url) === m && H.isMintDeletedRow(r))
  );
};
export const touchedMintInfoRows = (
  rows: C.LocalMintInfoRow[],
  url: string,
  nowSec: number,
): C.LocalMintInfoRow[] | null => {
  const ex = H.getMintInfoByUrlMap(rows).get(url);
  const now = Math.max(1, Math.floor(nowSec));
  if (!ex || H.isMintDeletedRow(ex))
    return [
      ...rows,
      {
        id: C.makeLocalId(),
        url,
        firstSeenAtSec: now,
        lastSeenAtSec: now,
        supportsMpp: null,
        feesJson: null,
        infoJson: null,
      },
    ];
  const firstSeen =
    (ex.firstSeenAtSec ?? 0) > 0 ? Math.floor(Number(ex.firstSeenAtSec)) : now;
  const idx = rows.findIndex((r) => r.id === ex.id);
  const cur = rows[idx];
  if (
    idx < 0 ||
    !cur ||
    (cur.url === url &&
      (cur.firstSeenAtSec ?? 0) === firstSeen &&
      (cur.lastSeenAtSec ?? 0) === now)
  )
    return null;
  const next = [...rows];
  next[idx] = { ...cur, url, firstSeenAtSec: firstSeen, lastSeenAtSec: now };
  return next;
};
export const refreshedMintInfoRows = (
  rows: C.LocalMintInfoRow[],
  url: string,
  fields: ReturnType<typeof H.mintInfoRowFields>,
  nowSec: number,
): C.LocalMintInfoRow[] => {
  const next = [...rows];
  const idx = next.findIndex((r) => normM(r.url) === url);
  const cur = next[idx];
  if (cur !== undefined) {
    next[idx] = { ...cur, ...fields, lastCheckedAtSec: nowSec };
    return next;
  }
  next.push({
    id: C.makeLocalId(),
    url,
    firstSeenAtSec: nowSec,
    lastSeenAtSec: nowSec,
    ...fields,
    lastCheckedAtSec: nowSec,
  });
  return next;
};
export const deletedMintInfoRows = (
  rows: readonly C.LocalMintInfoRow[],
  url: string,
) => rows.map((r) => (normM(r.url) === url ? { ...r, isDeleted: 1 } : r));
const FORGET_AFTER_SEC = 300;
interface MintReachability {
  readonly markUnreachable: (mint: L.MintUrl) => void;
  readonly markReachable: (mint: L.MintUrl) => void;
  readonly isUnreachable: (mint: L.MintUrl) => boolean;
  readonly rank: (
    mints: Arr.NonEmptyReadonlyArray<L.MintUrl>,
  ) => Arr.NonEmptyReadonlyArray<L.MintUrl>;
}
export const makeMintReachability = (now = C.nowSeconds): MintReachability => {
  const failedAt = new Map<L.MintUrl, number>();
  const isUnreachable = (m: L.MintUrl) => {
    const at = failedAt.get(m);
    return at !== undefined && now() - at < FORGET_AFTER_SEC;
  };
  return {
    markUnreachable: (m) => void failedAt.set(m, now()),
    markReachable: (m) => void failedAt.delete(m),
    isUnreachable,
    rank: (ms) => Arr.sort(ms, Order.mapInput(Order.Boolean, isUnreachable)),
  };
};
const mintReachabilityAtom = KR(() => makeMintReachability());
export const attemptAtMints = async <A>(
  mints: Arr.NonEmptyReadonlyArray<L.MintUrl>,
  reach: MintReachability,
  isOnline: () => boolean,
  attempt: (mint: L.MintUrl) => Promise<A>,
  unreachable: (outcome: A) => boolean,
): Promise<{ readonly mint: L.MintUrl; readonly outcome: A }> => {
  let [mint, ...rest] = reach.rank(mints);
  for (;;) {
    const outcome = await attempt(mint);
    if (!unreachable(outcome))
      return (reach.markReachable(mint), { mint, outcome });
    if (!isOnline()) return { mint, outcome };
    reach.markUnreachable(mint);
    const [next, ...others] = rest;
    if (next === undefined) return { mint, outcome };
    St.logApp(
      "cashu.mintUnreachableSkipped",
      `${mint} did not answer; trying ${next}`,
      { mint, next },
    );
    [mint, rest] = [next, others];
  }
};
interface TxExtra {
  direction?: "in" | "out";
  unit?: string | null;
  fee?: number | null;
  contactId?: string | null;
  note?: string | null;
  details?: C.JsonValue | null;
}
export const txEvent = (
  transactionId: C.LoggedPaymentEventParams["transactionId"],
  amount: number,
  mint: string | null,
  method: C.PaymentMethod,
  phase: C.PaymentPhase,
  extra: TxExtra = {},
): C.LoggedPaymentEventParams => ({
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
  details?: C.JsonValue | null;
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
const compactDetails = (v: C.JsonValue | null | undefined): string | null => {
  if (!C.isRecord(v)) return null;
  const out: Record<string, C.JsonValue> = {};
  for (const k of DETAIL_KEYS) {
    const s = strAt(v, k);
    if (s) out[k] = s;
  }
  const due = v.recurringDueAtSec;
  if (typeof due === "number" && Number.isInteger(due) && due > 0)
    out.recurringDueAtSec = due;
  if (Array.isArray(v.usedInputTokens)) {
    const used = v.usedInputTokens.flatMap((t) =>
      typeof t === "string" && t.trim() ? [H.createCashuTokenId(t.trim())] : [],
    );
    if (used.length) out.usedTokenIds = used;
  }
  const gained = [strAt(v, "gainedToken"), strAt(v, "acceptedToken")]
    .filter((t): t is string => t !== null)
    .map(H.createCashuTokenId);
  if (gained.length) out.gainedTokenIds = [...new Set(gained)];
  const issued = strAt(v, "issuedToken");
  if (issued) out.issuedTokenId = H.createCashuTokenId(issued);
  if (!Object.keys(out).length) return null;
  try {
    const j = JSON.stringify(out);
    return j && j !== "null" ? j : null;
  } catch {
    return null;
  }
};
const isLegacyEvent = (v: unknown): v is C.LocalPaymentEvent =>
  C.isRecord(v) &&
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
  const [phase, rawMethod] = [St.trim(e.phase), St.trim(e.method)];
  const status =
    base === "ok" && (phase === "publish" || phase === "melt")
      ? "pending"
      : base;
  const rawCid = St.trim(e.contactId);
  const pCid = isUnknownContactId(rawCid)
    ? null
    : S.ContactId.fromUnknown(rawCid);
  const amount = posInt(e.amount);
  // Omit fee=0: `transaction.fee` is `nullOr(PositiveInt)` and invalid mutations drop the Evolu batch.
  const fee = posInt(e.fee);
  const method = ne(
    rawMethod === "unknown" && phase === "swap" ? "cashu_emit" : rawMethod,
    100,
  );
  const mint = ne(St.trim(e.mint), 1000);
  const unit = ne(St.trim(e.unit), 100);
  const error = ne(St.trim(e.error).slice(0, 1000), 1000);
  const note = ne(St.trim(e.note).slice(0, 1000), 1000);
  const detailsJson = ne(compactDetails(e.details) ?? "");
  return {
    createdAtSec,
    direction: e.direction,
    status,
    ...(pCid?.ok && { contactId: pCid.value }),
    ...(amount !== undefined && { amount }),
    ...(fee !== undefined && { fee }),
    ...(method && { method }),
    ...(mint && { mint }),
    ...(unit && { unit }),
    ...(error && { error }),
    ...(note && { note }),
    ...(detailsJson && { detailsJson }),
  };
};
const decDetails = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, C.JsonValue)),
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
    ...(cur.status !== "ok" && { status }),
    ...(detailsJson !== undefined && {
      detailsJson: JSON.stringify({
        ...readDetails(cur.detailsJson),
        ...readDetails(detailsJson),
      }),
    }),
  };
};
export const logPayStep = (step: string, data?: C.PaymentLogData): void =>
  St.logApp(
    "pay.step",
    `Contact payment: ${step}`,
    { step, ...data },
    {
      ...(typeof data?.clientId === "string" && { client: data.clientId }),
      ...(typeof data?.messageId === "string" && { message: data.messageId }),
    },
  );
export const makePaymentLog = ({
  kv,
  ownerId,
  transactions,
}: Ro<{
  kv: KeyValueStorage;
  ownerId: string;
  transactions: Pick<S.TransactionsRepository, "byId" | "insert" | "update">;
}>) => {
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
  const writePaymentRow = async (event: C.LoggedPaymentEventParams) => {
    try {
      return await insertTx(
        event.transactionId,
        buildTransactionInsertPayload({
          createdAtSec: C.nowSeconds(),
          event: { ...event, contactId: event.contactId || null },
        }),
      );
    } catch (e) {
      console.warn("[linky][transactions] payment log failed", e);
      return false;
    }
  };
  return {
    logPaymentEvent: (e: C.LoggedPaymentEventParams) => void writePaymentRow(e),
    writePaymentRow,
    migrateLegacyPaymentEvents: () => {
      if (migrated) return;
      migrated = true;
      const key = ownKey(C.LOCAL_PAYMENT_EVENTS_STORAGE_KEY_PREFIX, ownerId);
      const doneKey = `${key}${LEGACY_SUFFIX}`;
      if (kv.getItem(doneKey) === "1") return;
      for (const item of C.readKvJson(
        kv,
        key,
        Schema.Array(Schema.Unknown),
        [],
      ))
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
type PaymentLog = ReturnType<typeof makePaymentLog>;
export const paymentLogAtom = Atom.keepAlive(
  St.mapAsync2(
    St.appOwnerIdAtom,
    St.transactionsRepositoryAtom,
    (ownerId, transactions, get) =>
      makePaymentLog({ kv: get(St.platformAtom).kv, ownerId, transactions }),
  ),
);
export interface MintMove {
  readonly sourceMint: string;
  readonly targetMint: string;
  readonly amountSat?: number;
}
export interface ConfirmedMintMove extends MintMove {
  readonly sourceBalance: number;
  readonly maxFromSource: number;
  readonly sweep?: boolean;
  readonly targetBalance?: number;
}
type MoveOpts = { readonly onStarted?: () => void };
export const planDefaultMintMove = (
  perMint: readonly { readonly mint: string; readonly amount: number }[],
  defaultMint: string | null,
  mainMintUrl: string,
): L.MintMovePlan | null => {
  const toMint = C.toMintUrl(defaultMint ?? mainMintUrl);
  if (toMint === null) return null;
  const bal = new Map<L.MintUrl, number>();
  for (const { amount, mint } of perMint) {
    const k = C.toMintUrl(mint);
    if (k !== null) bal.set(k, (bal.get(k) ?? 0) + amount);
  }
  return L.planMintMove({
    toMint,
    balances: Array.from(bal, ([mint, amount]) => ({ mint, amount })),
  });
};
const isStillConfirmable = (
  m: ConfirmedMintMove,
  cur: L.WalletBalances,
  def: string | null,
  main: string,
) => {
  const bal = cur.perMint
    .filter((e) => normM(e.mint) === normM(m.sourceMint))
    .reduce((s, e) => s + e.amount, 0);
  const fits =
    m.maxFromSource >= m.sourceBalance
      ? bal === m.sourceBalance
      : bal >= (m.sweep === true ? m.sourceBalance : m.maxFromSource);
  if (!fits) return false;
  if (m.targetBalance === undefined) return true;
  const p = planDefaultMintMove(cur.perMint, def, main);
  return (
    p !== null &&
    p.fromMint === C.toMintUrl(m.sourceMint) &&
    p.toMint === C.toMintUrl(m.targetMint) &&
    p.sourceBalance === m.sourceBalance &&
    p.targetBalance === m.targetBalance
  );
};
export const makeMoveFundsCommands = (
  d: Ro<{
    allowTestMints: boolean;
    defaultMint: string | null;
    mainMintUrl: string;
    linkshu: Pick<
      LinkshuCommands,
      | "autoswapCashu"
      | "estimateAutoswapCashu"
      | "readWalletBalances"
      | "resolveAutoswapSource"
    >;
    ops: Pick<WalletOps, "runExclusiveTask">;
    rememberSeenMint: (mint: string) => void;
  }>,
) => {
  const { linkshu: ls, ops } = d;
  const curBal = () => visBal(ls, d.allowTestMints);
  const claimAttempt = async (
    move: MintMove & { readonly maxFromSourceSat?: number },
  ) => {
    try {
      d.rememberSeenMint(move.targetMint);
      const o = await ls.autoswapCashu(move);
      if (isOk(o)) return { _tag: "Moved", receipt: o.success } as const;
      const e = o.failure;
      if (
        e._tag === "PaymentFailed" &&
        normM(e.mint) === normM(move.targetMint)
      )
        return St.tag("ClaimPending");
      const detail = errOf(e);
      return e._tag === "InsufficientFunds" || e._tag === "MaxTotalExceeded"
        ? ({ _tag: "Insufficient", detail } as const)
        : St.fail(detail);
    } catch (e) {
      return St.fail(errOf(e));
    }
  };
  const claim = async (m: MintMove) => {
    const o = await claimAttempt(m);
    return o._tag === "Insufficient" ? St.fail(o.detail) : o;
  };
  const resolveSrc = async (mint: string) => {
    try {
      return Result.succeed(await ls.resolveAutoswapSource(mint));
    } catch (e) {
      return Result.fail(St.fail(errOf(e)));
    }
  };
  return {
    estimateMintMove: async (
      move: MintMove,
      opts?: { readonly exact?: boolean },
    ) => {
      try {
        const o = await ls.estimateAutoswapCashu({
          ...move,
          ...opts,
          sourceMint: await ls.resolveAutoswapSource(move.sourceMint),
        });
        if (isOk(o)) return { _tag: "Estimated", estimate: o.success } as const;
        return {
          _tag:
            o.failure._tag === "InsufficientFunds"
              ? ("Insufficient" as const)
              : ("Failed" as const),
          detail: errOf(o.failure),
        };
      } catch (e) {
        return St.fail(errOf(e));
      }
    },
    moveMintFunds: (move: MintMove, opts?: MoveOpts) =>
      runExclusiveOrBusy(ops, () => (opts?.onStarted?.(), claim(move))),
    moveConfirmedMintFunds: (move: ConfirmedMintMove, opts?: MoveOpts) =>
      runExclusiveOrBusy(ops, async () => {
        const cur = await curBal();
        if (!isStillConfirmable(move, cur, d.defaultMint, d.mainMintUrl))
          return { _tag: "Changed", balances: cur } as const;
        opts?.onStarted?.();
        const src = await resolveSrc(move.sourceMint);
        if (isFail(src)) return src.failure;
        const o = await claimAttempt({
          sourceMint: src.success,
          targetMint: move.targetMint,
          maxFromSourceSat: move.maxFromSource,
          ...(move.amountSat !== undefined && { amountSat: move.amountSat }),
        });
        return o._tag === "Insufficient"
          ? ({ _tag: "Changed", balances: await curBal() } as const)
          : o;
      }),
    meltToDefaultMint: async (opts?: MoveOpts) => {
      const targetMint = normM(d.defaultMint ?? d.mainMintUrl);
      if (!targetMint) return St.tag("InvalidTarget");
      const plan = planDefaultMintMove(
        (await curBal()).perMint,
        d.defaultMint,
        d.mainMintUrl,
      );
      if (plan === null) return St.tag("Unavailable");
      return runExclusiveOrBusy(ops, async () => {
        opts?.onStarted?.();
        const src = await resolveSrc(plan.fromMint);
        if (isFail(src)) return src.failure;
        const o = await claim({ sourceMint: src.success, targetMint });
        return o._tag === "Moved"
          ? ({
              _tag: "Moved",
              movedAmount: o.receipt.movedAmount,
              targetMint,
            } as const)
          : o._tag === "ClaimPending"
            ? ({ _tag: "ClaimPending", amount: plan.sourceBalance } as const)
            : o;
      });
    },
  };
};
export const moveFundsCommandsAtom = St.mapAsync2(
  linkshuCommandsAtom,
  ownerStorageAtom,
  (linkshu, storage, get) =>
    makeMoveFundsCommands({
      allowTestMints: get(St.allowTestMintsAtom),
      defaultMint: get(defaultMintAtom),
      linkshu,
      mainMintUrl: get(St.platformAtom).config.mainMintUrl,
      ops: get(walletOpsAtom),
      rememberSeenMint: storage.rememberSeenMint,
    }),
);
const CLAIM_IDLE_MS = 25_000;
const CLAIM_FAST_MS = 5_000;
const CLAIM_LOCK_TTL_MS = 20_000;
const REPORTED_GRACE_SEC = 86_400;
type Received = Ro<{
  amount: number;
  mint: string;
  operationId: L.OperationId;
  method: C.PaymentMethod;
  knownTokens: readonly string[];
}>;
interface NpubCashClaimEvents {
  readonly onReceived: (p: Received) => void;
  readonly onReceiveFailed: (detail: string) => void;
  readonly onUnsaved: (token: string) => void;
}
export interface NpubCashAdoptingQuotes {
  readonly start: (q: C.UpstreamPaidQuote) => void;
  readonly markReported: (mint: string, quoteId: string) => void;
  readonly isReported: (mint: string, quoteId: string) => boolean;
  readonly remove: (mint: string, quoteId: string) => void;
  readonly has: (mint: string, quoteId: string) => boolean;
}
const decJson = Schema.decodeUnknownSync(C.JsonValue);
export const makeNpubCashAuthHeader = async (
  nsec: string | null,
  url: string,
  method: string,
  payload?: Record<string, string>,
): Promise<string> => {
  if (!nsec) throw new Error("Missing nsec");
  const sk = N.decodeNsec(nsec);
  if (!sk) throw new Error("Invalid nsec");
  return N.makeNip98AuthHeader(
    payload === undefined ? { url, method } : { url, method, payload },
    sk,
    N.UnixSeconds.make(C.nowSeconds()),
  );
};
export const updateNpubCashMint = async (
  a: Ro<{
    currentNpub: string | null;
    currentNsec: string | null;
    mint: string;
    serverUrl: string;
  }>,
): Promise<void> => {
  if (!a.currentNpub) throw new Error("Missing npub");
  if (!a.currentNsec) throw new Error("Missing nsec");
  const cleaned = normM(a.mint);
  if (!cleaned) return;
  const url = `${a.serverUrl}/api/v2/user/mint`;
  const payload = { mint_url: cleaned };
  const res = await fetch(url, {
    method: "PATCH",
    headers: {
      Authorization: await makeNpubCashAuthHeader(
        a.currentNsec,
        url,
        "PATCH",
        payload,
      ),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("npub.cash mint update failed");
};
export const fetchNpubCashInfo = async (
  serverUrl: string,
  nsec: string | null,
  signal: AbortSignal,
): Promise<C.JsonValue | null> => {
  const url = `${serverUrl}/api/v2/user/info`;
  const res = await fetch(url, {
    method: "GET",
    headers: { Authorization: await makeNpubCashAuthHeader(nsec, url, "GET") },
    signal,
  });
  return res.ok ? decJson(await res.json()) : null;
};
const emitCashu = (
  tag: string,
  summary: string,
  server: string,
  payload: unknown,
  links: Record<string, string | string[]> = {},
) => {
  if (getInspectorEmissionEnabled())
    reportInspectorRows([
      {
        at: Date.now(),
        channel: "cashu",
        tag,
        summary,
        links,
        context: { server },
        payload,
      },
    ]);
};
const AdoptingQuote = Schema.Struct({
  quote: Schema.String,
  expiresAt: Schema.NullOr(Schema.Number),
  reported: Schema.Boolean,
});
type AdoptingQuote = typeof AdoptingQuote.Type;
const decAdopting = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(AdoptingQuote)),
);
export const makeNpubCashAdoptingQuotes = (
  kv: KeyValuePort,
  ownerKey: (p: string) => string,
): NpubCashAdoptingQuotes => {
  const key = ownerKey(C.LOCAL_NPUB_CASH_ADOPTING_QUOTES_STORAGE_KEY_PREFIX);
  const idOf = (m: string, q: string) => `${normM(m)} ${q}`;
  const read = () => {
    const now = C.nowSeconds();
    return Option.getOrElse(
      decAdopting(kv.getItem(key) ?? ""),
      () => [],
    ).filter(
      (e) =>
        !e.reported ||
        e.expiresAt === null ||
        e.expiresAt + REPORTED_GRACE_SEC > now,
    );
  };
  const find = (m: string, q: string) =>
    read().find((e) => e.quote === idOf(m, q));
  const write = (es: readonly AdoptingQuote[]) =>
    es.length
      ? void kv.trySetItem(key, JSON.stringify(es))
      : kv.removeItem(key);
  return {
    start: ({ mint, quoteId, expiresAt }) => {
      if (!find(mint, quoteId))
        write([
          ...read(),
          { quote: idOf(mint, quoteId), expiresAt, reported: false },
        ]);
    },
    markReported: (m, q) =>
      write(
        read().map((e) =>
          e.quote === idOf(m, q) ? { ...e, reported: true } : e,
        ),
      ),
    isReported: (m, q) => find(m, q)?.reported === true,
    remove: (m, q) =>
      void (
        kv.getItem(key) !== null &&
        write(read().filter((e) => e.quote !== idOf(m, q)))
      ),
    has: (m, q) => find(m, q) !== undefined,
  };
};
export const npubCashAdoptingQuotesAtom = Atom.readable((get) =>
  AsyncResult.map(get(ownerStorageAtom), (s) =>
    makeNpubCashAdoptingQuotes(get(St.platformAtom).kv, s.key),
  ),
);
export const npubCashSyncedMintAtom = K<string | null>(null);
interface NpubCashSession {
  inFlight: boolean;
  unsaved: readonly string[];
  readonly offeredCopies: Set<string>;
}
export const makeNpubCashSession = (): NpubCashSession => ({
  inFlight: false,
  unsaved: [],
  offeredCopies: new Set(),
});
const npubCashSessionAtom = KR(makeNpubCashSession);
export const makeNpubCashCommands = (
  d: Ro<{
    adoptingQuotes: NpubCashAdoptingQuotes;
    allowTestMints: boolean;
    currentNpub: string | null;
    currentNsec: string | null;
    isWalletBusy: () => boolean;
    kv: KeyValuePort;
    linkshu: Pick<
      LinkshuCommands,
      "adoptPaidCashuQuote" | "readCashuTopupOperation" | "receiveCashuToken"
    >;
    logPaymentEvent: PaymentLog["logPaymentEvent"];
    writePaymentRow: PaymentLog["writePaymentRow"];
    ops: Pick<WalletOps, "runQueuedTask">;
    ownerKey: (prefix: string) => string;
    servers: NpubCashServers;
    session: NpubCashSession;
    withTabLockIfFree: LifecyclePort["withTabLockIfFree"];
  }>,
) => {
  const {
    adoptingQuotes: aq,
    kv,
    linkshu: ls,
    ops,
    ownerKey,
    servers,
    session,
  } = d;
  const auth = (
    url: string,
    method: string,
    payload?: Record<string, string>,
  ) => makeNpubCashAuthHeader(d.currentNsec, url, method, payload);
  const rxEvent = (
    p: Received,
    unit: string | null,
    note: string | null,
    details?: C.JsonValue,
  ) =>
    txEvent(opTx(p.operationId), p.amount, p.mint, p.method, "receive", {
      direction: "in",
      unit,
      note,
      ...(details !== undefined && { details }),
    });
  const receiveToken = async (
    tokenText: string,
    ev: NpubCashClaimEvents,
  ): Promise<boolean> => {
    const raw = tokenText.trim();
    if (!raw) return true;
    const parsed = L.parseTokenText(raw);
    return ops.runQueuedTask(async () => {
      try {
        if (C.isHiddenTestMint(parsed?.mint ?? null, d.allowTestMints))
          return false;
        const o = await ls.receiveCashuToken(raw, { automatic: true });
        if (isFail(o)) {
          const e = o.failure;
          if (e._tag === "CounterLockTimeout") return false;
          if (e._tag !== "TokenAlreadyKnown" && e._tag !== "ReceiveDeferred")
            ev.onReceiveFailed(C.describeTaggedCashuError(e) ?? e._tag);
          return true;
        }
        const r = o.success;
        const p: Received = {
          amount: r.amount,
          mint: r.mint,
          operationId: r.operationId,
          method: "cashu_receive",
          knownTokens: [raw, r.tokenText],
        };
        d.logPaymentEvent(
          rxEvent(p, r.unit, H.readCashuTokenMemo(r.tokenText)),
        );
        ev.onReceived(p);
        return true;
      } catch (e) {
        return (
          ev.onReceiveFailed(C.getUnknownErrorMessage(e, "Accept failed")),
          false
        );
      }
    });
  };
  const receiveClaims = async (
    inboxKey: string,
    tokens: readonly string[],
    ev: NpubCashClaimEvents,
  ) => {
    for (const t of tokens) {
      if (await receiveToken(t, ev)) {
        C.removeFromClaimInbox(kv, inboxKey, t);
        session.unsaved = session.unsaved.filter((u) => u !== t);
      } else if (session.unsaved.includes(t) && !session.offeredCopies.has(t)) {
        session.offeredCopies.add(t);
        ev.onUnsaved(t);
      }
    }
  };
  const collectV1 = async (ev: NpubCashClaimEvents) => {
    const inboxKey = ownerKey(C.LOCAL_NPUB_CASH_CLAIM_INBOX_STORAGE_KEY_PREFIX);
    session.unsaved = C.addToClaimInbox(kv, inboxKey, session.unsaved);
    await receiveClaims(
      inboxKey,
      [...C.readClaimInbox(kv, inboxKey), ...session.unsaved],
      ev,
    );
    const url = `${servers.serverUrl}/api/v1/claim`;
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: await auth(url, "GET"),
        "X-Linky-Client": "v2",
      },
      signal: AbortSignal.timeout(C.NPUB_CASH_REQUEST_TIMEOUT_MS),
    });
    const claimed = res.ok
      ? C.extractUniqueClaimTokens(decJson(await res.json()))
      : [];
    const refused = C.addToClaimInbox(kv, inboxKey, claimed);
    if (refused.length) {
      emitCashu(
        "npubCash.claimsUnsaved",
        `storage refused ${refused.length} claimed npub.cash tokens; kept for this session only`,
        servers.serverUrl,
        { count: refused.length },
      );
      session.unsaved = [
        ...session.unsaved,
        ...refused.filter((t) => !session.unsaved.includes(t)),
      ];
    }
    await receiveClaims(inboxKey, claimed, ev);
  };
  const reportAdopted = async (
    q: C.UpstreamPaidQuote,
    amount: number,
    mint: string,
    operationId: L.OperationId,
    knownTokens: readonly string[],
    ev: NpubCashClaimEvents,
  ) => {
    const p: Received = {
      amount,
      mint,
      operationId,
      method: "lightning_address",
      knownTokens,
    };
    const det = { lightningInvoice: q.invoice, quoteId: q.quoteId };
    if (!(await d.writePaymentRow(rxEvent(p, "sat", null, det)))) return false;
    aq.markReported(q.mint, q.quoteId);
    return (ev.onReceived(p), true);
  };
  const adoptQuote = async (
    q: C.UpstreamPaidQuote,
    ev: NpubCashClaimEvents,
  ): Promise<boolean> => {
    if (C.isHiddenTestMint(q.mint, d.allowTestMints)) return false;
    if (aq.isReported(q.mint, q.quoteId)) return true;
    const earlier = aq.has(q.mint, q.quoteId);
    const o = await ops.runQueuedTask(
      () => (aq.start(q), ls.adoptPaidCashuQuote(q)),
    );
    if (isOk(o)) {
      const r = o.success;
      return reportAdopted(
        q,
        r.amount,
        r.mint,
        r.operationId,
        [r.tokenText],
        ev,
      );
    }
    if (o.failure._tag === "QuoteAlreadyIssued") {
      const op = earlier
        ? await ls.readCashuTopupOperation(q.mint, q.quoteId)
        : null;
      return op?.status === "done"
        ? reportAdopted(q, op.amount, op.mint, op.id, [], ev)
        : true;
    }
    return o.failure._tag === "MintRejected";
  };
  const sweepQuotes =
    (baseUrl: string, prefix: string) => async (ev: NpubCashClaimEvents) => {
      const key = ownerKey(prefix);
      const ledger = C.parseUpstreamQuoteLedger(kv.getItem(key));
      const listing = await C.listUpstreamPaidQuotes({
        baseUrl,
        since: ledger.since,
        offset: ledger.offset,
        makeNip98AuthHeader: auth,
      });
      if (listing === null) return;
      const fresh = listing.paid.filter(
        (q) => !C.isUpstreamQuoteSettled(ledger, q.quoteId),
      );
      emitCashu(
        "npubCash.upstreamQuotesListed",
        `${new URL(baseUrl).host} lists ${listing.paid.length} paid quotes, ${fresh.length} new`,
        baseUrl,
        {
          since: ledger.since,
          nextOffset: listing.nextOffset,
          paid: listing.paid.length,
          fresh: fresh.map(({ quoteId, mint, amountSat, locked }) => ({
            quoteId,
            mint,
            amountSat,
            locked,
          })),
        },
        { quote: fresh.map((q) => q.quoteId) },
      );
      const settled: C.UpstreamPaidQuote[] = [];
      for (const q of fresh) if (await adoptQuote(q, ev)) settled.push(q);
      kv.setItem(
        key,
        JSON.stringify(
          C.settleUpstreamQuotes(
            ledger,
            settled,
            listing.nextOffset,
            settled.length < fresh.length,
          ),
        ),
      );
      for (const q of settled) aq.remove(q.mint, q.quoteId);
    };
  const runPoll = async (fast: boolean, ev: NpubCashClaimEvents) => {
    if (session.inFlight) return;
    const lastKey = ownerKey(
      C.LOCAL_NPUB_CASH_CLAIM_LAST_ATTEMPT_STORAGE_KEY_PREFIX,
    );
    const [lastMs, nowMs] = [Number(kv.getItem(lastKey)), Date.now()];
    if (
      Number.isFinite(lastMs) &&
      lastMs > 0 &&
      nowMs - lastMs < (fast ? CLAIM_FAST_MS : CLAIM_IDLE_MS)
    )
      return;
    kv.setItem(lastKey, String(nowMs));
    session.inFlight = true;
    try {
      const jobs = [
        collectV1,
        sweepQuotes(
          servers.serverUrl,
          C.LOCAL_NPUB_LINKY_QUOTES_STORAGE_KEY_PREFIX,
        ),
        ...(servers.upstreamUrl
          ? [
              sweepQuotes(
                servers.upstreamUrl,
                C.LOCAL_NPUB_CASH_UPSTREAM_QUOTES_STORAGE_KEY_PREFIX,
              ),
            ]
          : []),
      ];
      for (const job of jobs) {
        try {
          await job(ev);
        } catch (e) {
          console.warn("[linky][npubcash] collect failed", e);
        }
      }
    } finally {
      session.inFlight = false;
    }
  };
  return {
    claim: async (
      { fast }: { readonly fast: boolean },
      ev: NpubCashClaimEvents,
    ) => {
      if (
        d.isWalletBusy() ||
        !d.currentNpub ||
        !d.currentNsec ||
        session.inFlight
      )
        return;
      try {
        await d.withTabLockIfFree({
          key: ownerKey(C.LOCAL_NPUB_CASH_CLAIM_LOCK_STORAGE_KEY_PREFIX),
          ttlMs: CLAIM_LOCK_TTL_MS,
          fn: () => runPoll(fast, ev),
        });
      } catch {
        // Skip poll on lock/storage failure; next poll retries.
      }
    },
  };
};
export const npubCashCommandsAtom = St.mapAsync3(
  linkshuCommandsAtom,
  paymentLogAtom,
  ownerStorageAtom,
  (linkshu, paymentLog, storage, get) => {
    const { config, kv, lifecycle } = get(St.platformAtom);
    return makeNpubCashCommands({
      adoptingQuotes: makeNpubCashAdoptingQuotes(kv, storage.key),
      allowTestMints: get(St.allowTestMintsAtom),
      currentNpub: get(St.currentNpubAtom),
      currentNsec: get(St.currentNsecAtom),
      isWalletBusy: () => get.registry.get(walletOpRunningAtom),
      kv,
      linkshu,
      logPaymentEvent: paymentLog.logPaymentEvent,
      writePaymentRow: paymentLog.writePaymentRow,
      ops: get(walletOpsAtom),
      ownerKey: storage.key,
      servers: config.npubCash,
      session: get(npubCashSessionAtom),
      withTabLockIfFree: lifecycle.withTabLockIfFree,
    });
  },
);
export type OnchainConfigState =
  | { readonly status: "loading" }
  | { readonly status: "unavailable" }
  | { readonly status: "ready"; readonly config: OnchainConfig };
const UNAVAIL_CFG: OnchainConfigState = { status: "unavailable" };
export const onchainConfigAtom = Links.linkstrRuntimeAtom.atom((get) => {
  const op = get(St.platformAtom).config.onchainOperator;
  if (op === null) return Stream.succeed(UNAVAIL_CFG);
  return Stream.unwrap(
    Effect.gen(function* () {
      const appData = yield* AppData;
      const q = new AppDataQuery({
        authors: [op.pubkey],
        identifiers: [ONCHAIN_CONFIG_IDENTIFIER],
      });
      const toSt = (
        evs: Parameters<typeof H.newestOnchainConfig>[0],
      ): OnchainConfigState => {
        const config = H.newestOnchainConfig(evs, op.pubkey);
        return config === null ? UNAVAIL_CFG : { status: "ready", config };
      };
      const init = appData.fetch(q).pipe(
        Effect.map(toSt),
        Effect.catch(() => Effect.succeed(UNAVAIL_CFG)),
      );
      const upd = yield* appData.watch(q);
      return Stream.concat(
        Stream.fromEffect(init),
        upd.pipe(Stream.map((e) => toSt([e]))),
      );
    }),
  );
});
export const onchainTransfersAtom = K<readonly H.OnchainTransferView[] | null>(
  null,
);
export interface OnchainSendPrefill {
  readonly payoutAddress: string;
  readonly amount: number | null;
}
export const onchainSendPrefillAtom = K<OnchainSendPrefill | null>(null);
export const paidOnchainSendIdsAtom = K<readonly S.OnchainTransferId[]>([]);
type MintBalance = Ro<{ mint: L.MintUrl; amount: number }>;
type PaymentRequestMintPlan =
  | Ro<{ _tag: "Direct"; mint: L.MintUrl; methodFee: number }>
  | Ro<{
      _tag: "NeedsMintMove";
      fromMint: L.MintUrl;
      toMint: L.MintUrl;
      amountSat: number;
    }>
  | Ro<{
      _tag: "Lightning";
      targetMint: string;
      addsMint: boolean;
      sources: readonly MintBalance[];
    }>
  | Ro<{ _tag: "Insufficient" }>;
export interface PlanPaymentRequestMintArgs {
  readonly amount: number;
  readonly acceptedMints: readonly string[];
  readonly mintsAdvisory?: boolean;
  readonly outsideMintFee?: number;
  readonly allowTestMints: boolean;
  readonly balances: L.WalletBalances;
  readonly defaultMint: string | null;
  readonly mainMintUrl: string;
  readonly userMints: readonly string[];
  readonly sendFee?: (mint: L.MintUrl, amount: number) => number;
  readonly isUnreachable?: (mint: L.MintUrl) => boolean;
}
export const planPaymentRequestMint = ({
  amount,
  acceptedMints,
  mintsAdvisory = false,
  outsideMintFee = 0,
  allowTestMints,
  balances,
  defaultMint,
  mainMintUrl,
  userMints,
  sendFee = () => 0,
  isUnreachable = () => false,
}: PlanPaymentRequestMintArgs): PaymentRequestMintPlan => {
  if (!Number.isFinite(amount) || amount <= 0) return St.tag("Insufficient");
  const anyMint = !acceptedMints.length;
  const accepted = [
    ...new Set(
      acceptedMints
        .map(normM)
        .filter((m) => m && !C.isHiddenTestMint(m, allowTestMints)),
    ),
  ];
  const isAcc = (m: string) => anyMint || accepted.includes(normM(m));
  const vis = balances.perMint.filter(
    (e) => !C.isHiddenTestMint(e.mint, allowTestMints),
  );
  const directFrom = (es: readonly MintBalance[], methodFee: number) =>
    L.rankSendMints({
      balances: es.filter(
        (e) => e.amount >= amount + methodFee + sendFee(e.mint, amount),
      ),
      amount,
      isPreferredMint: H.isSpellingOf(defaultMint),
    }).map((mint) => ({ _tag: "Direct", mint, methodFee }) as const);
  const directs = [
    ...directFrom(
      vis.filter((e) => isAcc(e.mint)),
      anyMint ? outsideMintFee : 0,
    ),
    ...(mintsAdvisory
      ? directFrom(
          vis.filter((e) => !isAcc(e.mint)),
          outsideMintFee,
        )
      : []),
  ];
  const direct = directs.find((p) => !isUnreachable(p.mint)) ?? directs[0];
  if (direct !== undefined) return direct;
  const move = planDefaultMintMove(vis, defaultMint, mainMintUrl);
  const spendable = Math.max(0, ...vis.map((e) => e.amount));
  if (
    move !== null &&
    isAcc(move.toMint) &&
    !C.isHiddenTestMint(move.toMint, allowTestMints) &&
    L.mintMoveCovers({ plan: move, amount, spendable })
  )
    return {
      _tag: "NeedsMintMove",
      fromMint: move.fromMint,
      toMint: move.toMint,
      amountSat: amount,
    };
  const known = userMints.map(normM);
  const targetMint =
    known.find((m) => accepted.includes(m)) ?? accepted[0] ?? null;
  if (targetMint === null) return St.tag("Insufficient");
  const sources = vis
    .filter((e) => e.amount > amount && normM(e.mint) !== targetMint)
    .sort((a, b) => a.amount - b.amount);
  return sources.length
    ? {
        _tag: "Lightning",
        targetMint,
        addsMint: !known.includes(targetMint),
        sources,
      }
    : St.tag("Insufficient");
};
// NUT-02 send + recipient redemption fee allowance (~1 proof per bit + 1 fee proof, twice).
export const sendFeeAllowance = (ppk: number | null, amount: number): number =>
  ppk === null || ppk <= 0
    ? 0
    : 2 * Math.ceil((ppk * (Math.trunc(amount).toString(2).length + 1)) / 1000);
export type FundsCheck =
  | Ro<{ _tag: "Covered" | "Insufficient" }>
  | Ro<{
      _tag: "NeedsMintMove";
      fromMint: L.MintUrl;
      toMint: L.MintUrl;
      amountSat: number;
    }>;
type Shortfall = Exclude<FundsCheck, Ro<{ _tag: "Covered" }>>;
type Failed = Ro<{ _tag: "Failed"; detail: string }>;
type NetErr = Ro<{ _tag: "NetworkError" }>;
type SendOpts = Ro<{ onSending?: () => void }>;
export type PayInvoiceOutcome =
  | Ro<{ _tag: "Paid"; receipt: L.MeltReceipt }>
  | Ro<{ _tag: "Pending"; pending: L.PaymentPending }>
  | Shortfall
  | Ro<{ _tag: "Busy" | "Invalid" }>
  | Failed
  | NetErr;
export type ContactPayment = Ro<{
  amountSat: number;
  contact: C.ContactRowLike;
  logCompletedOnly?: boolean;
  memo?: string | null;
  paymentNoticeContext?: N.PaymentNoticeContext;
  paymentNoticeOfferId?: string;
  isPaymentAuthorized?: () => boolean;
  replyContext?: Msg.ReplyContext | null;
}>;
export type PaymentRequestQuote =
  | Ro<{
      _tag: "Direct";
      amount: number;
      fee: number;
      mint: L.MintUrl;
      methodFee: number;
    }>
  | Ro<{
      _tag: "Lightning";
      amount: number;
      fee: number;
      sourceMint: L.MintUrl;
      targetMint: string;
      addsMint: boolean;
      moveAmount: number;
    }>;
export type QuotePaymentRequestOutcome =
  | PaymentRequestQuote
  | Shortfall
  | Ro<{ _tag: "LockingUnsupported" }>
  | Failed
  | NetErr;
type LightningInvoiceQuote = Ro<{
  _tag: "Quoted";
  amount: number;
  fee: number;
  mint: L.MintUrl;
  quoteId: L.QuoteId;
  maxTotal: L.Amount;
}>;
export type QuoteLightningInvoiceOutcome =
  | LightningInvoiceQuote
  | Ro<{ _tag: "Invalid" | "Insufficient" }>
  | Failed
  | NetErr;
export type PayInvoiceOptions = SendOpts &
  Ro<{
    amountSat?: number | undefined;
    quote?: LightningInvoiceQuote | undefined;
  }>;
export type PaymentsDeps = Ro<{
  allowHttpPost: boolean;
  allowTestMints: boolean;
  chat: Pick<
    Msg.ChatWrites,
    "appendLocalNostrMessage" | "latestMessages" | "updateLocalNostrMessage"
  >;
  defaultMint: string | null;
  currentNpub: string | null;
  currentNsec: string | null;
  isOnline: () => boolean;
  linkshu: Pick<
    LC.LinkshuCommands,
    | "autoswapCashu"
    | "cashuTransferLifecycle"
    | "estimateAutoswapCashu"
    | "fetchMintInfo"
    | "meltCashuInvoice"
    | "quoteCashuMelt"
    | "readWalletBalances"
    | "sendCashuToken"
  >;
  linkstr: Pick<Links.LinkstrCommands, "enqueueOutbox" | "sendPaymentNotice">;
  logPaymentEvent: PaymentLog["logPaymentEvent"];
  lnurlProxyOrigin: string | null;
  mainMintUrl: string;
  mintFeePpk: (mint: string) => number | null;
  mintReachability: MintReachability;
  ops: Pick<WalletOps, "runExclusiveTask">;
  userMints: () => ReadonlyArray<string>;
}>;
const NET: NetErr = St.tag("NetworkError");
const INS = St.tag("Insufficient");
const postFail = (
  o: Exclude<L.PostPaymentRequestPayloadOutcome, { _tag: "Delivered" }>,
) =>
  o._tag === "HttpError"
    ? `Payment request POST ${o.status}`
    : o._tag === "NetworkError"
      ? o.detail
      : "Payment request POST url is not https";
const invAmt = (
  p: { readonly amountSat: number | null } | null,
  entered: number | undefined,
) =>
  p?.amountSat != null
    ? { amountSat: p.amountSat, amountless: false }
    : {
        amountSat:
          entered !== undefined && Number.isSafeInteger(entered) && entered > 0
            ? entered
            : null,
        amountless: true,
      };
const lnurlDetails = (
  lightningAddress: string | null,
  lightningInvoice: string,
  a: L.LnurlPaySuccessAction | null,
): Record<string, C.JsonValue> => ({
  lightningAddress,
  lightningInvoice,
  ...(a?.tag === "message" && { lnurlSuccessMessage: a.message }),
  ...(a?.tag === "url" && {
    lnurlSuccessUrl: a.url,
    ...(a.description && { lnurlSuccessUrlDescription: a.description }),
  }),
});
export const makePaymentsCommands = (d: PaymentsDeps) => {
  const { linkshu: ls, logPaymentEvent: logEv, ops, isOnline: online } = d;
  const lc = ls.cashuTransferLifecycle;
  const fetchLn = H.makeLnurlInvoiceFetcher(d.lnurlProxyOrigin);
  const bals = () => visBal(ls, d.allowTestMints);
  const isNet = (e: unknown) => !online() || isUnr(e);
  const shortfall = (cur: L.WalletBalances, amountSat: number): Shortfall => {
    const p = planDefaultMintMove(cur.perMint, d.defaultMint, d.mainMintUrl);
    return p &&
      L.mintMoveCovers({ plan: p, amount: amountSat, spendable: cur.spendable })
      ? {
          _tag: "NeedsMintMove",
          fromMint: p.fromMint,
          toMint: p.toMint,
          amountSat,
        }
      : INS;
  };
  const sendMints = (cur: L.WalletBalances, amt: number) =>
    rankMints(cur, d.defaultMint, amt);
  const atMints = <A>(
    mints: Arr.NonEmptyReadonlyArray<L.MintUrl>,
    fn: (m: L.MintUrl) => Promise<A>,
    unr: (o: A) => boolean,
  ) => attemptAtMints(mints, d.mintReachability, online, fn, unr);
  const logOut = (
    txId: C.LoggedPaymentEventParams["transactionId"],
    amount: number,
    mint: string,
    method: C.PaymentMethod,
    phase: C.PaymentPhase,
    ex?: TxExtra,
  ) => logEv(txEvent(txId, amount, mint, method, phase, ex));
  const logMelt = (
    r: L.MeltReceipt,
    m: C.PaymentMethod,
    details: Record<string, C.JsonValue>,
    contactId: string | null,
    note: string | null,
  ) =>
    logOut(
      quoteTx("melt", r.mint, r.quoteId),
      r.paidAmount,
      r.mint,
      m,
      "complete",
      {
        contactId,
        details,
        fee: r.feePaid + r.swapFee,
        note,
      },
    );
  const logPend = (
    p: L.PaymentPending,
    m: C.PaymentMethod,
    details: Record<string, C.JsonValue>,
    contactId: string | null,
    note: string | null,
  ) =>
    logOut(opTx(p.operationId), p.amount, p.mint, m, "melt", {
      contactId,
      details: { ...details, meltQuoteId: p.quoteId },
      note,
    });
  const melt = async (args: LC.MeltCashuInvoiceArgs) => {
    const o = await catchF(ls.meltCashuInvoice(args));
    if (isOk(o)) return o;
    const e = o.failure;
    return Result.fail({
      detail: errOf(e),
      pending: e instanceof L.PaymentPending ? e : null,
      network: isNet(e),
      unreachable: isUnr(e),
    });
  };
  const returnSend = (id: string) =>
    lc.returnToWallet(id).catch(() => undefined);
  const onAuthLost = async (id: string) => {
    St.logApp(
      "paymentRequest.authorizationLost",
      "Payment authorization changed before token delivery; returning funds",
      null,
      { operation: id },
    );
    await returnSend(id);
  };
  const sendPending = (
    mints: Arr.NonEmptyReadonlyArray<L.MintUrl>,
    mk: (
      m: L.MintUrl,
    ) => Omit<
      Parameters<LC.LinkshuCommands["sendCashuToken"]>[0],
      "mint" | "produceAs"
    >,
  ) =>
    atMints(
      mints,
      (mint) =>
        catchF(ls.sendCashuToken({ ...mk(mint), mint, produceAs: "pending" })),
      isUnrRes,
    );
  const nostrPeer = <B extends "MissingContactNpub" | "InvalidContact">(
    c: C.ContactRowLike,
    bad: B,
  ) => {
    if (!d.currentNsec || !d.currentNpub) return St.tag("MissingIdentity");
    const contactNpub = St.trim(c.npub);
    if (!N.decodeNpub(contactNpub)) return St.tag(bad);
    const id = S.ContactId.fromUnknown(c.id);
    return id.ok
      ? ({
          _tag: "Nostr",
          contactId: id.value,
          contactNpub,
          currentNpub: d.currentNpub,
        } as const)
      : St.tag("InvalidContact");
  };
  const resolveTransport = (
    req: H.CashuPaymentRequestMessageInfo,
    rec: C.ContactRowLike | null,
  ) => {
    if (rec !== null) return nostrPeer(rec, "InvalidContact");
    const url = St.trim(req.transportPostUrl);
    if (!url) return St.tag("NoTransport");
    return L.isAllowedPaymentRequestPostUrl(url, { allowHttp: d.allowHttpPost })
      ? ({ _tag: "Post", url } as const)
      : St.tag("InsecureTransport");
  };
  const publishSend = async (
    r: L.SendReceipt,
    token: string,
    peer: { contactId: S.ContactId; contactNpub: string; currentNpub: string },
    extra: Partial<
      Pick<
        Parameters<typeof H.publishCashuMessagePayment>[0],
        | "paymentNoticeContext"
        | "paymentNoticeOfferId"
        | "recipientRelays"
        | "replyContext"
      >
    > = {},
  ) => {
    const pub = await H.publishCashuMessagePayment({
      ...peer,
      ...extra,
      appendLocalNostrMessage: d.chat.appendLocalNostrMessage,
      batches: [{ amount: r.amount, mint: r.mint, token, unit: r.unit }],
      enqueueOutbox: d.linkstr.enqueueOutbox,
      logPayStep,
      nostrMessagesLocal: d.chat.latestMessages(),
      pendingMessageId: null,
      sendPaymentNotice: d.linkstr.sendPaymentNotice,
      updateLocalNostrMessage: d.chat.updateLocalNostrMessage,
    });
    if (!pub.hasPendingMessages)
      void lc.forget(r.operationId).then(
        () =>
          H.reportCashuSendForgotten({
            mint: r.mint,
            reason: "message-published",
            operationId: r.operationId,
          }),
        (e: unknown) =>
          St.logApp(
            "cashu.sendForgetFailed",
            "Could not close a published send; it stays pending",
            { error: St.errMsg(e) },
            { operation: r.operationId },
          ),
      );
    return pub;
  };
  const fundsFor = async (amountSat: number): Promise<FundsCheck> => {
    const cur = await bals();
    return amountSat <= cur.spendable
      ? St.tag("Covered")
      : shortfall(cur, amountSat);
  };
  const quoteLightningInvoice = async (
    invoice: string,
    entered?: number,
  ): Promise<QuoteLightningInvoiceOutcome> => {
    const norm = invoice.trim();
    const { amountSat, amountless } = invAmt(
      L.getLightningInvoicePreview(norm),
      entered,
    );
    if (amountSat === null) return St.tag("Invalid");
    if (!online()) return NET;
    const mints = sendMints(await bals(), amountSat);
    if (!nonEmpty(mints)) return INS;
    const { mint, outcome: o } = await atMints(
      mints,
      (m) =>
        catchF(
          ls.quoteCashuMelt({
            invoice: norm,
            mint: m,
            ...(amountless && { amountSat }),
          }),
        ),
      isUnrRes,
    );
    if (isFail(o)) return isNet(o.failure) ? NET : St.fail(errOf(o.failure));
    const { maxTotal, quote: q } = o.success;
    return {
      _tag: "Quoted",
      amount: q.amount,
      fee: maxTotal - q.amount,
      mint,
      quoteId: q.quoteId,
      maxTotal,
    };
  };
  const payLightningInvoice = async (
    invoice: string,
    opts?: PayInvoiceOptions,
  ): Promise<PayInvoiceOutcome> => {
    const norm = invoice.trim();
    if (!norm) return St.tag("Invalid");
    if (!online()) return NET;
    const pv = L.getLightningInvoicePreview(norm);
    const { amountSat, amountless } = invAmt(pv, opts?.amountSat);
    const cur = await bals();
    if (amountSat !== null && amountSat > cur.spendable)
      return shortfall(cur, amountSat);
    if (cur.spendable <= 0) return INS;
    return runExclusiveOrBusy(ops, async (): Promise<PayInvoiceOutcome> => {
      const q = opts?.quote;
      const mints = q ? [q.mint] : sendMints(cur, amountSat ?? 1);
      if (!nonEmpty(mints)) return INS;
      opts?.onSending?.();
      const details = { lightningInvoice: norm };
      const note = pv?.description ?? null;
      const { outcome: o } = await atMints(
        mints,
        (mint) =>
          melt({
            invoice: norm,
            mint,
            amountSat: amountless && amountSat !== null ? amountSat : undefined,
            confirmed: q && { quoteId: q.quoteId, maxTotal: q.maxTotal },
          }),
        (r) => isFail(r) && r.failure.unreachable,
      );
      if (isFail(o)) {
        const { detail, pending, network } = o.failure;
        if (pending !== null)
          return (
            logPend(pending, "lightning_invoice", details, null, note),
            { _tag: "Pending", pending }
          );
        return network ? NET : St.fail(detail);
      }
      logMelt(o.success, "lightning_invoice", details, null, note);
      return { _tag: "Paid", receipt: o.success };
    });
  };
  const payLightningAddress = async (
    a: Ro<{
      lnAddress: string;
      amountSat: number;
      contact: C.ContactPayRowLike | null;
      comment?: string | null;
      preview?: L.LnurlPayPreview | null;
    }>,
    opts?: SendOpts,
  ) => {
    const [target, comment] = [a.lnAddress.trim(), St.trim(a.comment) || null];
    const cur = await bals();
    if (a.amountSat > cur.spendable) return shortfall(cur, a.amountSat);
    if (!target || cur.spendable <= 0) return St.tag("Invalid");
    if (!Number.isFinite(a.amountSat) || a.amountSat <= 0)
      return St.tag("InvalidAmount");
    if (!online()) return NET;
    return runExclusiveOrBusy(ops, async () => {
      let addr = H.inferLightningAddressFromLnurlTarget(target);
      const mints = sendMints(cur, a.amountSat);
      if (!nonEmpty(mints)) return INS;
      opts?.onSending?.();
      const cid = a.contact?.id ?? null;
      const lFail = (detail: string, network: boolean, unreachable = false) =>
        ({ _tag: "LadderFailed", detail, network, unreachable }) as const;
      const payFrom = async (mint: L.MintUrl) => {
        const bal = cur.perMint.find((e) => e.mint === mint)?.amount ?? 0;
        const attempts = L.buildPaymentAmountAttempts(a.amountSat, bal);
        const seen = new Set(attempts);
        for (let i = 0; i < attempts.length; i += 1) {
          const amt = attempts[i]!;
          const retry = (msg: string) => {
            if (!L.isRetryablePaymentAmountFailure(msg)) return false;
            for (const n of L.buildPaymentFailureAmountAttempts(amt, msg))
              if (!seen.has(n)) {
                seen.add(n);
                attempts.push(n);
              }
            return i < attempts.length - 1;
          };
          let inv: string;
          let act: L.LnurlPaySuccessAction | null;
          try {
            const f = await fetchLn(
              target,
              amt,
              comment ?? undefined,
              a.preview,
            );
            if (f.lightningAddress) addr = f.lightningAddress;
            [inv, act] = [f.pr, f.successAction];
          } catch (e) {
            const [detail, net] = [St.errMsg(e), !online()];
            if (!net && retry(detail)) continue;
            return lFail(detail, net);
          }
          const note =
            comment ?? L.getLightningInvoicePreview(inv)?.description ?? null;
          const o = await melt({ invoice: inv, mint });
          if (isFail(o)) {
            const { detail, pending, network, unreachable } = o.failure;
            if (pending !== null) {
              logPend(
                pending,
                "lightning_address",
                { lightningAddress: addr, lightningInvoice: inv },
                cid,
                note,
              );
              return { _tag: "Pending", pending } as const;
            }
            if (!network && retry(detail)) continue;
            return lFail(detail, network, unreachable);
          }
          logMelt(
            o.success,
            "lightning_address",
            lnurlDetails(addr, inv, act),
            cid,
            note,
          );
          return {
            _tag: "Paid",
            receipt: o.success,
            lightningAddress: addr,
            successAction: act,
          } as const;
        }
        return lFail("unknown", false);
      };
      const { outcome: o } = await atMints(
        mints,
        payFrom,
        (r) => r._tag === "LadderFailed" && r.unreachable,
      );
      return o._tag !== "LadderFailed"
        ? o
        : o.network
          ? NET
          : St.fail(o.detail);
    });
  };
  const payContact = (p: ContactPayment, opts?: SendOpts) =>
    runExclusiveOrBusy(ops, async () => {
      const { amountSat, contact, isPaymentAuthorized: isAuth } = p;
      const note = St.trim(p.memo) || null;
      if (isAuth && !isAuth()) return St.tag("AuthorizationChanged");
      const peer = nostrPeer(contact, "MissingContactNpub");
      if (peer._tag !== "Nostr") return peer;
      if (!online()) return NET;
      const cur = await bals();
      logPayStep("start", {
        amountSat,
        cashuBalance: cur.spendable,
        contactId: peer.contactId,
      });
      const mints = sendMints(cur, amountSat);
      if (!nonEmpty(mints)) return INS;
      opts?.onSending?.();
      const { outcome: sent } = await sendPending(
        mints,
        (mint) => (
          logPayStep("mint-selected", { amountSat, mint }),
          { amountSat, memo: note }
        ),
      );
      if (isFail(sent))
        return isNet(sent.failure)
          ? NET
          : ({
              _tag: "Failed",
              detail: errOf(sent.failure),
              insufficient: isTag(sent.failure, "InsufficientFunds"),
            } as const);
      const r = sent.success;
      if (isAuth && !isAuth())
        return (
          await onAuthLost(r.operationId),
          St.tag("AuthorizationChanged")
        );
      logPayStep("swap-ok", {
        changeAmount: r.changeAmount,
        feePaid: r.feePaid,
        mint: r.mint,
        sendAmount: r.amount,
      });
      let pub;
      try {
        pub = await publishSend(r, r.tokenText, peer, {
          ...(p.paymentNoticeContext && {
            paymentNoticeContext: p.paymentNoticeContext,
          }),
          ...(p.paymentNoticeOfferId && {
            paymentNoticeOfferId: p.paymentNoticeOfferId,
          }),
          ...(p.replyContext && { replyContext: p.replyContext }),
        });
      } catch (e) {
        return {
          _tag: "Failed",
          detail: St.errMsg(e),
          insufficient: false,
        } as const;
      }
      if (!p.logCompletedOnly || !pub.hasPendingMessages)
        logOut(
          opTx(r.operationId),
          r.amount,
          r.mint,
          "cashu_chat",
          pub.hasPendingMessages ? "publish" : "complete",
          {
            contactId: peer.contactId,
            details: { issuedToken: r.tokenText },
            note,
          },
        );
      return {
        _tag: "Sent",
        receipt: r,
        contactId: peer.contactId,
        queued: pub.hasPendingMessages,
        publishErrors: pub.publishErrors.map((e) => e.error),
      } as const;
    });
  const quoteLightning = async (
    plan: Extract<PaymentRequestMintPlan, { _tag: "Lightning" }>,
    req: H.CashuPaymentRequestMessageInfo,
    amountSat: number,
  ): Promise<QuotePaymentRequestOutcome> => {
    const failQ = (e: unknown): QuotePaymentRequestOutcome =>
      isNet(e) ? NET : St.fail(errOf(e));
    const fetched = await catchF(ls.fetchMintInfo(plan.targetMint));
    if (isFail(fetched)) return failQ(fetched.failure);
    if (req.lockTo !== null && !fetched.success.supportsP2pk)
      return St.tag("LockingUnsupported");
    const moveAmount =
      amountSat + sendFeeAllowance(fetched.success.inputFeePpk, amountSat);
    let lastErr: unknown = null;
    for (const src of plan.sources) {
      const est = await catchF(
        ls.estimateAutoswapCashu({
          sourceMint: src.mint,
          targetMint: plan.targetMint,
          amountSat: moveAmount,
        }),
      );
      if (isFail(est)) {
        if (!isTag(est.failure, "InsufficientFunds")) lastErr = est.failure;
        continue;
      }
      if (est.success.totalFromSource > src.amount) continue;
      return {
        _tag: "Lightning",
        amount: amountSat,
        fee: est.success.totalFromSource - amountSat,
        sourceMint: src.mint,
        targetMint: plan.targetMint,
        addsMint: plan.addsMint,
        moveAmount,
      };
    }
    return lastErr === null ? INS : failQ(lastErr);
  };
  const quotePaymentRequest = async (
    req: H.CashuPaymentRequestMessageInfo,
    amountSat: number,
  ): Promise<QuotePaymentRequestOutcome> => {
    if (!online()) return NET;
    const plan = planPaymentRequestMint({
      amount: amountSat,
      acceptedMints: req.mintUrls,
      mintsAdvisory: req.mintsAdvisory,
      outsideMintFee: req.outsideMintFee,
      allowTestMints: d.allowTestMints,
      balances: await bals(),
      defaultMint: d.defaultMint,
      mainMintUrl: d.mainMintUrl,
      userMints: d.userMints(),
      sendFee: (m, a) => sendFeeAllowance(d.mintFeePpk(m), a),
      isUnreachable: d.mintReachability.isUnreachable,
    });
    const q: QuotePaymentRequestOutcome =
      plan._tag === "Direct"
        ? {
            _tag: "Direct",
            amount: amountSat,
            fee:
              sendFeeAllowance(d.mintFeePpk(plan.mint), amountSat) +
              plan.methodFee,
            mint: plan.mint,
            methodFee: plan.methodFee,
          }
        : plan._tag === "Lightning"
          ? await quoteLightning(plan, req, amountSat)
          : plan;
    H.reportPaymentRequestPlanned({
      requestId: req.requestId,
      amount: amountSat,
      plan: q._tag,
      fee: "fee" in q ? q.fee : null,
      mint:
        q._tag === "Direct"
          ? q.mint
          : q._tag === "Lightning"
            ? q.targetMint
            : null,
      sourceMint: q._tag === "Lightning" ? q.sourceMint : null,
      addsMint: q._tag === "Lightning" && q.addsMint,
      acceptedMints: req.mintUrls,
    });
    return q;
  };
  const payPaymentRequest = async (
    a: Ro<{
      request: H.CashuPaymentRequestMessageInfo;
      quote: PaymentRequestQuote;
      recipient: C.ContactRowLike | null;
      replyContext?: Msg.ReplyContext | null;
      isPaymentAuthorized?: () => boolean;
    }>,
    opts?: SendOpts,
  ) => {
    const { request: req, quote } = a;
    const isAuth = () => !a.isPaymentAuthorized || a.isPaymentAuthorized();
    const tr = resolveTransport(req, a.recipient);
    if (tr._tag !== "Nostr" && tr._tag !== "Post") return tr;
    if (!isAuth()) return St.tag("AuthorizationChanged");
    if (!online()) return NET;
    const contactId = tr._tag === "Nostr" ? tr.contactId : null;
    return runExclusiveOrBusy(ops, async () => {
      opts?.onSending?.();
      let movedTo: string | null = null;
      const failed = (detail: string, insufficient = false, network = false) =>
        network && movedTo === null
          ? NET
          : ({ _tag: "Failed", detail, insufficient, movedTo } as const);
      let mint: L.MintUrl;
      let moveFee = 0;
      if (quote._tag === "Lightning") {
        const mv = await catchF(
          ls.autoswapCashu({
            sourceMint: quote.sourceMint,
            targetMint: quote.targetMint,
            amountSat: quote.moveAmount,
          }),
        );
        const ok = isOk(mv);
        const detail = ok ? null : errOf(mv.failure);
        H.reportPaymentRequestLightningMove({
          requestId: req.requestId,
          sourceMint: quote.sourceMint,
          targetMint: quote.targetMint,
          moveAmount: quote.moveAmount,
          outcome: ok ? "moved" : "failed",
          operationId: ok ? mv.success.operationId : null,
          feePaid: ok ? mv.success.feePaid : null,
          detail,
        });
        if (!ok) return failed(detail!, false, isNet(mv.failure));
        [mint, moveFee, movedTo] = [
          mv.success.targetMint,
          mv.success.feePaid,
          mv.success.targetMint,
        ];
      } else mint = quote.mint;
      const { outcome: sent } = await sendPending([mint], () => ({
        amountSat:
          quote._tag === "Direct"
            ? quote.amount + quote.methodFee
            : quote.amount,
        memo: req.description,
        lockTo: req.lockTo,
        includeRecipientFee: true,
      }));
      if (isFail(sent)) {
        if (isTag(sent.failure, "LockingUnsupported") && movedTo === null)
          return St.tag("LockingUnsupported");
        return failed(
          errOf(sent.failure),
          isTag(sent.failure, "InsufficientFunds"),
          isNet(sent.failure),
        );
      }
      const r = sent.success;
      if (!isAuth()) {
        await onAuthLost(r.operationId);
        return movedTo !== null
          ? failed("authorization changed")
          : St.tag("AuthorizationChanged");
      }
      const logDel = (
        outcome: "delivered" | "queued" | "failed",
        detail: string | null,
      ) =>
        H.reportPaymentRequestDelivery({
          requestId: req.requestId,
          transport: tr._tag === "Nostr" ? "nostr" : "post",
          outcome,
          operationId: r.operationId,
          amount: r.amount,
          mint: r.mint,
          detail,
        });
      const payload = {
        id: req.requestId,
        memo: req.description,
        mint: r.mint,
        unit: r.unit,
        proofs: r.proofs,
      };
      let queued = false;
      if (tr._tag === "Nostr") {
        try {
          queued = (
            await publishSend(r, L.encodePaymentRequestPayload(payload), tr, {
              recipientRelays: req.transportRelays,
              ...(a.replyContext && { replyContext: a.replyContext }),
            })
          ).hasPendingMessages;
        } catch (e) {
          const detail = St.errMsg(e);
          return (logDel("failed", detail), failed(detail));
        }
      } else {
        const del = await L.postPaymentRequestPayload({
          url: tr.url,
          payload,
          allowHttp: d.allowHttpPost,
        });
        if (del._tag !== "Delivered") {
          const detail = postFail(del);
          logDel("failed", detail);
          await returnSend(r.operationId);
          return failed(
            detail,
            false,
            del._tag === "NetworkError" || !online(),
          );
        }
        await lc.forget(r.operationId);
        H.reportCashuSendForgotten({
          mint: r.mint,
          reason: "payment-request-posted",
          operationId: r.operationId,
        });
      }
      logDel(queued ? "queued" : "delivered", null);
      logOut(
        opTx(r.operationId),
        r.amount,
        r.mint,
        "cashu_chat",
        queued ? "publish" : "complete",
        {
          contactId,
          fee: moveFee + r.feePaid,
          note: req.description,
          details: {
            issuedToken: r.tokenText,
            ...(req.requestId && { requestId: req.requestId }),
            ...(tr._tag === "Post" && { postUrl: tr.url }),
          },
        },
      );
      return { _tag: "Paid", receipt: r, contactId, queued } as const;
    });
  };
  return {
    fundsFor,
    payContact,
    payLightningAddress,
    payLightningInvoice,
    quoteLightningInvoice,
    payPaymentRequest,
    quotePaymentRequest,
  };
};
export const paymentsCommandsAtom = St.mapAsync3(
  Msg.chatWritesAtom,
  LC.linkshuCommandsAtom,
  paymentLogAtom,
  (chat, linkshu, paymentLog, get) => {
    const { config, lifecycle } = get(St.platformAtom);
    return makePaymentsCommands({
      allowHttpPost: config.isDev,
      allowTestMints: get(St.allowTestMintsAtom),
      chat,
      currentNpub: get(St.currentNpubAtom),
      currentNsec: get(St.currentNsecAtom),
      defaultMint: get(defaultMintAtom),
      isOnline: lifecycle.isOnline,
      linkshu,
      linkstr: Links.linkstrCommands(get.registry),
      logPaymentEvent: paymentLog.logPaymentEvent,
      lnurlProxyOrigin: config.lnurlProxyOrigin,
      mainMintUrl: config.mainMintUrl,
      mintFeePpk: (m) =>
        H.getMintFeePpk(
          get.registry.get(mintInfoByUrlAtom).get(normM(m))?.feesJson,
        ),
      mintReachability: get(mintReachabilityAtom),
      ops: get(walletOpsAtom),
      userMints: () =>
        H.requestMintUrls({
          allowTestMints: get(St.allowTestMintsAtom),
          defaultMintUrl: get(defaultMintAtom),
          mainMintUrl: config.mainMintUrl,
          mintUrls: get.registry
            .get(mintInfoDedupedAtom)
            .map((r) => r.canonicalUrl),
        }),
    });
  },
);
export const receiveMethodAtom = St.kvSeededAtom(
  C.getInitialReceiveMethod,
  (kv, m) => kv.setItem(C.RECEIVE_METHOD_STORAGE_KEY, m),
  { persistSeed: true },
);
export const payWithCashuEnabledAtom = St.kvSeededAtom(
  C.getInitialPayWithCashuEnabled,
  (kv, on) => kv.setItem(C.PAY_WITH_CASHU_STORAGE_KEY, on ? "1" : "0"),
  { persistSeed: true },
);
export const lightningInvoiceAutoPayLimitAtom = St.kvSeededAtom(
  C.getInitialLightningInvoiceAutoPayLimit,
  (kv, l) =>
    kv.setItem(C.LIGHTNING_INVOICE_AUTO_PAY_LIMIT_STORAGE_KEY, String(l)),
  { persistSeed: true },
);
export const recurringSchedulerAtom = ownerCommandsAtom<{
  readonly runNow: () => Promise<void>;
  readonly recoverEnvelopes: () => Promise<void>;
}>();
export const recurringDeleteArm = armAtoms<string>(5000);
const recurringReadAtom = St.liveAtom(
  St.recurringPaymentsRepositoryAtom,
  (r) => r,
);
export const recurringPaymentOrdersAtom = KR(
  (get): ReadonlyArray<RecurringPaymentOrder> | null =>
    Option.getOrNull(
      Option.map(AsyncResult.value(get(recurringReadAtom)), (rs) =>
        rs
          .flatMap((r) => readRecurringPaymentOrder(r) ?? [])
          .sort((a, b) => a.schedule.nextDueAtSec - b.schedule.nextDueAtSec),
      ),
    ),
);
export const recurringPaymentPrefillAtom = K<{
  readonly amountSat: number | null;
  readonly contactId: string;
} | null>(null);
export const tokenBulkCheckBusyAtom = K(false);
export const tokenRecoveryAtom = K<{
  readonly busy: boolean;
  readonly progress: L.RestoreProgress | null;
}>({
  busy: false,
  progress: null,
});
export const tokenContactPickAtom = K<S.CashuOperationId | null>(null);
export const issueTokenAmountAtom = K("");
export const receiveTokenDraftAtom = K("");
const makeGuard = () => {
  let running = false;
  return {
    isRunning: () => running,
    enter: () => void (running = true),
    leave: () => void (running = false),
  };
};
export const tokenRunGuardsAtom = KR(() => ({
  reclaim: makeGuard(),
  recover: makeGuard(),
}));
export type RecoverMode = "missing" | "reclaim" | "all";
type StartedOpts = { readonly onStarted?: () => void };
export type TokensDeps = Ro<{
  allowTestMints: boolean;
  chat: Pick<
    Msg.ChatWrites,
    "appendLocalNostrMessage" | "updateLocalNostrMessage"
  >;
  defaultMint: string | null;
  currentNsec: string | null;
  isOnline: () => boolean;
  linkshu: Pick<
    LinkshuCommands,
    | "cashuTransferLifecycle"
    | "checkAllCashuTokens"
    | "checkCashuTransfer"
    | "readWalletBalances"
    | "reclaimCashuTokens"
    | "restoreCashuTokens"
    | "sendCashuToken"
  >;
  linkstr: Pick<Links.LinkstrCommands, "enqueueOutbox" | "sendPaymentNotice">;
  logPaymentEvent: PaymentLog["logPaymentEvent"];
  mintReachability: MintReachability;
  ops: Pick<WalletOps, "runExclusiveTask" | "runQueuedTask">;
}>;
const isPk = Schema.is(N.Pubkey);
const decTok = Schema.decodeUnknownResult(N.CashuTokenText);
export const restoreCandidates = (
  a: Ro<{
    allowTestMints: boolean;
    defaultMint: string | null;
    isMintDeleted: (mint: string) => boolean;
    knownMints: readonly string[];
    mainMintUrl: string;
  }>,
): readonly L.MintUrl[] => {
  const parse = (us: readonly string[]) =>
    us.flatMap((u) => L.parseMintUrl(u) ?? []);
  const keep = new Set(parse([a.mainMintUrl, a.defaultMint ?? ""]));
  return [...new Set([...parse(a.knownMints), ...keep])].filter(
    (m) =>
      (keep.has(m) || !a.isMintDeleted(m)) &&
      !C.isHiddenTestMint(m, a.allowTestMints),
  );
};
export const makeTokensCommands = (d: TokensDeps) => {
  const { linkshu: ls, logPaymentEvent: logEv, ops } = d;
  const lc = ls.cashuTransferLifecycle;
  const upd =
    (
      run: (
        id: string,
      ) => Promise<Result.Result<unknown, { readonly _tag: string }>>,
    ) =>
    async (id: string) => {
      try {
        const o = await run(id);
        if (isOk(o)) return St.tag("Done");
        return {
          _tag:
            o.failure._tag === "InvalidTransferTransition"
              ? ("InvalidTransition" as const)
              : ("Failed" as const),
          detail: errOf(o.failure),
        };
      } catch (e) {
        return St.fail(errOf(e));
      }
    };
  const forget = upd(lc.forget);
  const issueToken = (
    { amountSat, memo }: Ro<{ amountSat: number; memo: string | null }>,
    opts?: StartedOpts,
  ) =>
    runExclusiveOrBusy(ops, async () => {
      opts?.onStarted?.();
      try {
        const mints = rankMints(
          await visBal(ls, d.allowTestMints),
          d.defaultMint,
          amountSat,
        );
        if (!nonEmpty(mints)) return INS;
        const { outcome: o } = await attemptAtMints(
          mints,
          d.mintReachability,
          d.isOnline,
          (mint) =>
            ls.sendCashuToken({ amountSat, memo, mint, produceAs: "issued" }),
          isUnrRes,
        );
        if (isFail(o))
          return {
            _tag: "Failed",
            detail: errOf(o.failure),
            insufficient: o.failure._tag === "InsufficientFunds",
          } as const;
        const r = o.success;
        logEv(
          txEvent(opTx(r.operationId), r.amount, r.mint, "unknown", "swap", {
            details: { issuedToken: r.tokenText },
            note: memo,
            unit: r.unit,
          }),
        );
        return { _tag: "Issued", receipt: r } as const;
      } catch (e) {
        return {
          _tag: "Failed",
          detail: St.errMsg(e),
          insufficient: false,
        } as const;
      }
    });
  const sendIssuedToken = async ({
    transfer: tr,
    contact,
    onClosed,
  }: Ro<{
    transfer: L.TokenTransfer | null;
    contact: C.ContactIdentityRowLike;
    onClosed?: () => void;
  }>) => {
    const tokText = tr?.tokenText ?? "";
    if (!tr || !tokText) return St.tag("InvalidToken");
    const cid = St.trim(contact.id);
    if (!cid) return St.tag("ContactNotFound");
    if (!d.currentNsec) return St.tag("MissingIdentity");
    const npub = C.normalizeNpubIdentifier(contact.npub ?? "");
    const pubHex =
      normalizePubkeyHex(contact.unknownPubkeyHex) ??
      (npub ? N.decodeNpub(npub) : null);
    if (!pubHex || !isPk(pubHex)) return St.tag("MissingContactNpub");
    const logSent = (phase: "complete" | "publish") =>
      logEv(
        txEvent(opTx(tr.id), tr.amount, tr.mint, "cashu_chat", phase, {
          contactId: cid,
          details: { usedInputTokens: [tokText] },
          note: H.readCashuTokenMemo(tokText),
          unit: tr.unit,
        }),
      );
    try {
      const id = N.identityFromNsec(d.currentNsec);
      if (!id) throw new Error("invalid nsec");
      const tok = decTok(tokText);
      if (isFail(tok)) throw new Error("invalid cashu token");
      const clientId = N.ClientId.make(C.makeLocalId());
      const pid = d.chat.appendLocalNostrMessage({
        contactId: cid,
        direction: "out",
        content: tokText,
        wrapId: `pending:${clientId}`,
        rumorId: null,
        pubkey: id.pubkey,
        createdAtSec: C.nowSeconds(),
        status: "pending",
        clientId,
      }).id;
      if (!pid) throw new Error("failed to persist message");
      const closed = await forget(tr.id);
      if (closed._tag !== "Done")
        return { _tag: "NotClosed", detail: closed.detail } as const;
      onClosed?.();
      const exit = await d.linkstr.enqueueOutbox({
        op: {
          _tag: "chat.token",
          draft: new N.TokenMessageDraft({
            to: pubHex,
            token: tok.success,
            clientId,
          }),
        },
        ref: N.OutboxRef.make(`message:${pid}`),
      });
      if (Exit.isFailure(exit)) return St.fail(Cause.pretty(exit.cause));
      d.chat.updateLocalNostrMessage(pid, {
        createdAtSec: exit.value.sentAt,
        rumorId: exit.value.rumorId,
      });
      if (!d.isOnline()) return (logSent("publish"), St.tag("Queued"));
      const nid = N.ClientId.make(C.makeLocalId());
      let [noticeOk, noticeErr, noticeWrap]: [
        boolean,
        string | null,
        string | null,
      ] = [false, null, null];
      try {
        const ne = await d.linkstr.sendPaymentNotice(
          new N.PaymentNoticeDraft({ to: pubHex, clientId: nid }),
        );
        if (Exit.isSuccess(ne))
          [noticeOk, noticeWrap] = [true, ne.value.recipientCopy.wrapId];
        else
          noticeErr =
            Option.getOrNull(Cause.findErrorOption(ne.cause))?._tag ?? null;
      } catch (e) {
        noticeErr = C.getUnknownErrorMessage(e, "publish failed");
      }
      logPayStep("payment-notice-publish", {
        anySuccess: noticeOk,
        clientId: nid,
        error: noticeErr,
        wrapId: noticeWrap,
      });
      return (logSent("complete"), St.tag("Sent"));
    } catch (e) {
      return St.fail(String(e ?? "unknown"));
    }
  };
  const recoverTokens = (
    {
      mode,
      mints,
      onProgress,
      recoverEnvelopes,
    }: Ro<{
      mode: RecoverMode;
      mints: readonly L.MintUrl[];
      onProgress: (p: L.RestoreProgress) => void;
      recoverEnvelopes: () => Promise<void>;
    }>,
    opts?: StartedOpts,
  ) =>
    ops.runQueuedTask(async () => {
      opts?.onStarted?.();
      if (!mints.length) return St.tag("NothingToScan");
      try {
        if (mode !== "missing") {
          const res = await ls.reclaimCashuTokens(
            mode === "all" ? mints : undefined,
          );
          if (mode === "all") await recoverEnvelopes();
          return {
            _tag: "Reclaimed",
            report: res.reclaim,
            incomplete:
              res.reclaim.unresolvedProofs.length > 0 ||
              (res.restore?.unavailableMints.length ?? 0) > 0,
          } as const;
        }
        const { restore, reclaim } = await ls.restoreCashuTokens(
          mints,
          onProgress,
        );
        await recoverEnvelopes();
        if (reclaim.reclaimedAmount > 0)
          logEv(
            txEvent(
              S.transactionIdForRestore(reclaim.reclaimedProofs),
              reclaim.reclaimedAmount,
              null,
              "cashu_restore",
              "restore",
              {
                direction: "in",
                details: { scannedMints: [...restore.scannedMints] },
              },
            ),
          );
        return {
          _tag: "Restored",
          restore,
          reclaim,
          incomplete:
            restore.unavailableMints.length > 0 ||
            reclaim.unresolvedProofs.length > 0,
        } as const;
      } catch (e) {
        return St.fail(String(e ?? "unknown"));
      }
    });
  let issuedCheck: Promise<{
    readonly claimed: readonly { amount: number; id: string }[];
  }> | null = null;
  const statusMap = {
    live: St.tag("Live"),
    spent: St.tag("Spent"),
    unavailable: St.tag("Unavailable"),
  } as const;
  return {
    forget,
    issueToken,
    sendIssuedToken,
    recoverTokens,
    markExternalized: upd(lc.markExternalized),
    markIssued: upd(lc.markIssued),
    returnToWallet: upd(lc.returnToWallet),
    checkToken: (id: string, opts?: StartedOpts) =>
      runExclusiveOrBusy(ops, async () => {
        opts?.onStarted?.();
        const o = await ls.checkCashuTransfer(id);
        return isFail(o) ? St.tag("Unknown") : statusMap[o.success.status];
      }),
    checkAllTokens: (opts?: StartedOpts) =>
      runExclusiveOrBusy(
        ops,
        async () => (
          opts?.onStarted?.(),
          { _tag: "Checked", report: await ls.checkAllCashuTokens() } as const
        ),
      ),
    checkIssuedClaims: () =>
      (issuedCheck ??= lc
        .checkIssuedClaims()
        .then((r) => ({
          claimed: r.claimed.map((e) => ({
            amount: e.amount,
            id: e.operationId,
          })),
        }))
        .finally(() => (issuedCheck = null))),
    reclaimTransfer: (id: string) =>
      ops.runQueuedTask(async () => {
        try {
          return { _tag: "Reclaimed", report: await lc.reclaim(id) } as const;
        } catch (e) {
          return St.fail(St.errMsg(e));
        }
      }),
  };
};
export const tokensCommandsAtom = St.mapAsync3(
  Msg.chatWritesAtom,
  linkshuCommandsAtom,
  paymentLogAtom,
  (chat, linkshu, paymentLog, get) =>
    makeTokensCommands({
      allowTestMints: get(St.allowTestMintsAtom),
      chat,
      currentNsec: get(St.currentNsecAtom),
      defaultMint: get(defaultMintAtom),
      isOnline: get(St.platformAtom).lifecycle.isOnline,
      linkshu,
      linkstr: Links.linkstrCommands(get.registry),
      logPaymentEvent: paymentLog.logPaymentEvent,
      mintReachability: get(mintReachabilityAtom),
      ops: get(walletOpsAtom),
    }),
);
export const topupAmountAtom = K("");
export const topupNoteAtom = K("");
export const activeTopupAtom = K<{
  readonly amountSat: number;
  readonly mint: string;
  readonly note: string | null;
  readonly quote: L.TopupQuote;
  readonly requestId: PaymentRequestId;
} | null>(null);
export const topupInvoiceErrorAtom = K<string | null>(null);
export const topupInvoiceBusyAtom = K(false);
export const topupInvoiceQrPayloadAtom = K<string | null>(null);
export const topupInvoiceCashuRequestAtom = K<string | null>(null);
export interface OnchainTransferPaymentOptions {
  readonly isPaymentAuthorized: () => boolean;
  readonly onPaid: () => void;
  readonly recipientName: string;
  readonly summary: string;
}
export type LightningInvoicePayment = "paid" | "notSent" | "unknown";
export interface WalletCommands {
  readonly payLightningInvoiceWithCashu: (
    invoice: string,
    amountSat?: number,
  ) => Promise<LightningInvoicePayment>;
  readonly payLightningAddressWithCashu: (
    lnAddress: string,
    amountSat: number,
    comment: string | null,
    preview: L.LnurlPayPreview | null,
  ) => Promise<void>;
  readonly paySelectedContact: (options: {
    note: string | null;
  }) => Promise<void>;
  readonly requestSelectedContact: (options: {
    note: string | null;
  }) => Promise<void>;
  readonly payChatPaymentRequest: (
    message: C.LocalNostrMessage,
    request: H.CashuPaymentRequestMessageInfo,
  ) => Promise<void>;
  readonly payOnchainTransferPaymentRequest: (
    request: H.CashuPaymentRequestMessageInfo,
    options: OnchainTransferPaymentOptions,
  ) => Promise<void>;
  readonly settleBankPaymentOffer: (
    message: C.LocalNostrMessage,
  ) => Promise<void>;
  readonly saveCashuFromText: (
    text: string,
    options: {
      navigateToTokens?: boolean;
      navigateToWallet?: boolean;
      onResolved?: (resolution: "terminal" | "transient") => void;
    },
  ) => Promise<void>;
  readonly restoreMissingTokens: () => Promise<void>;
  readonly reclaimHandedOutTokens: () => Promise<void>;
  readonly restoreAndReclaimAllTokens: () => Promise<void>;
  readonly confirmLightningInvoicePayment: () => Promise<void>;
  readonly closeLightningInvoiceConfirmation: () => void;
  readonly confirmCashuPaymentRequest: () => Promise<void>;
  readonly enterCashuPaymentRequestAmount: (amountSat: number) => Promise<void>;
  readonly closeCashuPaymentRequestConfirmation: () => void;
  readonly confirmPaymentMintMelt: () => Promise<void>;
  readonly closePaymentMintMeltConfirmation: () => void;
  readonly confirmLnurlWithdraw: () => Promise<void>;
  readonly closeLnurlWithdrawConfirmation: () => void;
}
export const walletCommandsAtom = ownerCommandsAtom<WalletCommands>();
