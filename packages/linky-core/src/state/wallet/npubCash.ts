import { parseTokenText, type OperationId } from "@linky-fit/linkshu";
import * as N from "@linky-fit/linkstr";
import { transactionIdForOperation } from "@linky-fit/linksync";
import { Option, Result, Schema } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import {
  getInspectorEmissionEnabled,
  reportInspectorRows,
} from "../../inspector/inspector";
import { describeTaggedCashuError } from "../../lib/cashuStoredError";
import { readCashuTokenMemo } from "../../lib/tokenMessageInfo";
import type {
  KeyValuePort,
  LifecyclePort,
  NpubCashServers,
} from "../../platform/ports";
import type { PaymentMethod } from "../../types/appTypes";
import { JsonValue } from "../../types/json";
import * as C from "../../utils/constants";
import { isHiddenTestMint, normalizeMintUrl } from "../../utils/mint";
import * as Inbox from "../../utils/npubCashClaimInbox";
import { extractUniqueClaimTokens } from "../../utils/npubCashClaimResponse";
import * as UQ from "../../utils/npubCashUpstreamQuotes";
import { nowSeconds } from "../../utils/time";
import { getUnknownErrorMessage } from "../../utils/unknown";
import { linkshuCommandsAtom, type LinkshuCommands } from "../linkshu/commands";
import { keep, keepRead, mapAsync3, platformAtom } from "../platform";
import { currentNpubAtom, currentNsecAtom } from "../session/session";
import { allowTestMintsAtom } from "../session/settings";
import { walletOpRunningAtom, walletOpsAtom, type WalletOps } from "./opQueue";
import { ownerStorageAtom } from "./ownerStorage";
import { paymentLogAtom, txEvent, type PaymentLog } from "./paymentLog";
const CLAIM_IDLE_MS = 25_000;
const CLAIM_FAST_MS = 5_000;
const CLAIM_LOCK_TTL_MS = 20_000;
const REPORTED_GRACE_SEC = 86_400;
type Received = Readonly<{
  amount: number;
  mint: string;
  operationId: OperationId;
  method: PaymentMethod;
  knownTokens: readonly string[];
}>;
export interface NpubCashClaimEvents {
  readonly onReceived: (p: Received) => void;
  readonly onReceiveFailed: (detail: string) => void;
  readonly onUnsaved: (token: string) => void;
}
export interface NpubCashAdoptingQuotes {
  readonly start: (q: UQ.UpstreamPaidQuote) => void;
  readonly markReported: (mint: string, quoteId: string) => void;
  readonly isReported: (mint: string, quoteId: string) => boolean;
  readonly remove: (mint: string, quoteId: string) => void;
  readonly has: (mint: string, quoteId: string) => boolean;
}
const decJson = Schema.decodeUnknownSync(JsonValue);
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
    N.UnixSeconds.make(nowSeconds()),
  );
};
export const updateNpubCashMint = async (
  a: Readonly<{
    currentNpub: string | null;
    currentNsec: string | null;
    mint: string;
    serverUrl: string;
  }>,
): Promise<void> => {
  if (!a.currentNpub) throw new Error("Missing npub");
  if (!a.currentNsec) throw new Error("Missing nsec");
  const cleaned = normalizeMintUrl(a.mint);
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
): Promise<JsonValue | null> => {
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
  const idOf = (m: string, q: string) => `${normalizeMintUrl(m)} ${q}`;
  const read = () => {
    const now = nowSeconds();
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
    es.length === 0
      ? kv.removeItem(key)
      : void kv.trySetItem(key, JSON.stringify(es));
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
    remove: (m, q) => {
      if (kv.getItem(key) !== null)
        write(read().filter((e) => e.quote !== idOf(m, q)));
    },
    has: (m, q) => find(m, q) !== undefined,
  };
};
export const npubCashAdoptingQuotesAtom = Atom.readable((get) =>
  AsyncResult.map(get(ownerStorageAtom), (s) =>
    makeNpubCashAdoptingQuotes(get(platformAtom).kv, s.key),
  ),
);
export const npubCashSyncedMintAtom = keep<string | null>(null);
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
const npubCashSessionAtom = keepRead(makeNpubCashSession);
export const makeNpubCashCommands = (
  d: Readonly<{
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
    details?: JsonValue,
  ) =>
    txEvent(
      transactionIdForOperation(p.operationId),
      p.amount,
      p.mint,
      p.method,
      "receive",
      {
        direction: "in",
        unit,
        note,
        ...(details === undefined ? {} : { details }),
      },
    );
  const receiveToken = async (
    tokenText: string,
    ev: NpubCashClaimEvents,
  ): Promise<boolean> => {
    const raw = tokenText.trim();
    if (!raw) return true;
    const parsed = parseTokenText(raw);
    return ops.runQueuedTask(async () => {
      try {
        if (isHiddenTestMint(parsed?.mint ?? null, d.allowTestMints))
          return false;
        const o = await ls.receiveCashuToken(raw, { automatic: true });
        if (Result.isFailure(o)) {
          const e = o.failure;
          if (e._tag === "CounterLockTimeout") return false;
          if (e._tag !== "TokenAlreadyKnown" && e._tag !== "ReceiveDeferred")
            ev.onReceiveFailed(describeTaggedCashuError(e) ?? e._tag);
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
        d.logPaymentEvent(rxEvent(p, r.unit, readCashuTokenMemo(r.tokenText)));
        ev.onReceived(p);
        return true;
      } catch (e) {
        ev.onReceiveFailed(getUnknownErrorMessage(e, "Accept failed"));
        return false;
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
        Inbox.removeFromClaimInbox(kv, inboxKey, t);
        session.unsaved = session.unsaved.filter((u) => u !== t);
      } else if (session.unsaved.includes(t) && !session.offeredCopies.has(t)) {
        session.offeredCopies.add(t);
        ev.onUnsaved(t);
      }
    }
  };
  const collectV1 = async (ev: NpubCashClaimEvents) => {
    const inboxKey = ownerKey(C.LOCAL_NPUB_CASH_CLAIM_INBOX_STORAGE_KEY_PREFIX);
    session.unsaved = Inbox.addToClaimInbox(kv, inboxKey, session.unsaved);
    await receiveClaims(
      inboxKey,
      [...Inbox.readClaimInbox(kv, inboxKey), ...session.unsaved],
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
      ? extractUniqueClaimTokens(decJson(await res.json()))
      : [];
    const refused = Inbox.addToClaimInbox(kv, inboxKey, claimed);
    if (refused.length > 0) {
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
    q: UQ.UpstreamPaidQuote,
    amount: number,
    mint: string,
    operationId: OperationId,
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
    if (
      !(await d.writePaymentRow(
        rxEvent(p, "sat", null, {
          lightningInvoice: q.invoice,
          quoteId: q.quoteId,
        }),
      ))
    )
      return false;
    aq.markReported(q.mint, q.quoteId);
    ev.onReceived(p);
    return true;
  };
  const adoptQuote = async (
    q: UQ.UpstreamPaidQuote,
    ev: NpubCashClaimEvents,
  ): Promise<boolean> => {
    if (isHiddenTestMint(q.mint, d.allowTestMints)) return false;
    if (aq.isReported(q.mint, q.quoteId)) return true;
    const earlier = aq.has(q.mint, q.quoteId);
    const o = await ops.runQueuedTask(
      () => (aq.start(q), ls.adoptPaidCashuQuote(q)),
    );
    if (Result.isSuccess(o)) {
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
      const ledger = UQ.parseUpstreamQuoteLedger(kv.getItem(key));
      const listing = await UQ.listUpstreamPaidQuotes({
        baseUrl,
        since: ledger.since,
        offset: ledger.offset,
        makeNip98AuthHeader: auth,
      });
      if (listing === null) return;
      const fresh = listing.paid.filter(
        (q) => !UQ.isUpstreamQuoteSettled(ledger, q.quoteId),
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
      const settled: UQ.UpstreamPaidQuote[] = [];
      for (const q of fresh) if (await adoptQuote(q, ev)) settled.push(q);
      kv.setItem(
        key,
        JSON.stringify(
          UQ.settleUpstreamQuotes(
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
    const lastMs = Number(kv.getItem(lastKey));
    const nowMs = Date.now();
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
export const npubCashCommandsAtom = mapAsync3(
  linkshuCommandsAtom,
  paymentLogAtom,
  ownerStorageAtom,
  (linkshu, paymentLog, storage, get) => {
    const { config, kv, lifecycle } = get(platformAtom);
    return makeNpubCashCommands({
      adoptingQuotes: makeNpubCashAdoptingQuotes(kv, storage.key),
      allowTestMints: get(allowTestMintsAtom),
      currentNpub: get(currentNpubAtom),
      currentNsec: get(currentNsecAtom),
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
