import type { ReviewToken } from "./mintTrust";
import { transactionIdForOperation } from "@linky-fit/linksync";
import { parseTokenText, type OperationId } from "@linky-fit/linkshu";
import {
  decodeNsec,
  makeNip98AuthHeader,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { Option, Result, Schema } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { getInspectorEmissionEnabled } from "../../inspector/inspector";
import { reportInspectorRows } from "../../inspector/inspector";
import { JsonValue } from "../../types/json";
import {
  LOCAL_NPUB_CASH_ADOPTING_QUOTES_STORAGE_KEY_PREFIX,
  LOCAL_NPUB_CASH_CLAIM_INBOX_STORAGE_KEY_PREFIX,
  LOCAL_NPUB_CASH_CLAIM_LAST_ATTEMPT_STORAGE_KEY_PREFIX,
  LOCAL_NPUB_CASH_CLAIM_LOCK_STORAGE_KEY_PREFIX,
  LOCAL_NPUB_CASH_UPSTREAM_QUOTES_STORAGE_KEY_PREFIX,
  LOCAL_NPUB_LINKY_QUOTES_STORAGE_KEY_PREFIX,
  NPUB_CASH_REQUEST_TIMEOUT_MS,
} from "../../utils/constants";
import type {
  KeyValuePort,
  LifecyclePort,
  NpubCashServers,
} from "../../platform/ports";
import { isHiddenTestMint, normalizeMintUrl } from "../../utils/mint";
import {
  addToClaimInbox,
  readClaimInbox,
  removeFromClaimInbox,
} from "../../utils/npubCashClaimInbox";
import { extractUniqueClaimTokens } from "../../utils/npubCashClaimResponse";
import {
  isUpstreamQuoteSettled,
  listUpstreamPaidQuotes,
  parseUpstreamQuoteLedger,
  settleUpstreamQuotes,
  type UpstreamPaidQuote,
  type UpstreamPaidQuotesListing,
} from "../../utils/npubCashUpstreamQuotes";
import { nowSeconds } from "../../utils/time";
import type { LocalizedError } from "../../utils/localizedError";
import { walletError } from "../../lib/walletError";
import { readCashuTokenMemo } from "../../lib/tokenMessageInfo";
import type {
  LoggedPaymentEventParams,
  PaymentMethod,
} from "../../types/appTypes";
import { linkshuCommandsAtom, type LinkshuCommands } from "../linkshu/commands";
import { platformAtom } from "../platform";
import { allowTestMintsAtom } from "../session/settings";
import { currentNpubAtom, currentNsecAtom } from "../session/session";
import { walletOpRunningAtom, walletOpsAtom, type WalletOps } from "./opQueue";
import { trustedMintsAtom, issuerUrl } from "./mintTrust";
import { ownerStorageAtom } from "./ownerStorage";
import { paymentLogAtom, type PaymentLog } from "./paymentLog";

const CLAIM_IDLE_MIN_INTERVAL_MS = 25_000;
const CLAIM_TOPUP_MIN_INTERVAL_MS = 5_000;
const CLAIM_LOCK_TTL_MS = 20_000;

/** A payment to the user's lightning address, received into the wallet. */
export interface NpubCashReceived {
  readonly amount: number;
  readonly mint: string;
  readonly operationId: OperationId;
  readonly method: PaymentMethod;
  /** Token texts the wallet now knows, to hide them from chat auto-claims. */
  readonly knownTokens: ReadonlyArray<string>;
  readonly receipt?: ReviewToken;
}

/** What one claim reports while it runs; the adapter turns it into UI. */
export interface NpubCashClaimEvents {
  readonly onReceived: (payment: NpubCashReceived) => void;
  readonly onReceiveFailed: (error: LocalizedError) => void;
  /** A token storage refused and the wallet could not receive yet; offered once per token. */
  readonly onUnsaved: (token: string) => void;
}

export interface NpubCashCommands {
  /**
   * Collects payments made to the user's lightning addresses, on both hosts
   * that resolve the same npub. Both list paid mint quotes (v2), which
   * linkshu adopts on the quote's mint; Linky's own server also still hands
   * over proofs its v1 compatibility service minted, as tokens (received
   * like a pasted token). Runs in one tab at a time, at most every 25 s (5 s
   * while `fast`, at once when `pushed`), and never while another wallet
   * operation runs; answers whether it ran.
   * Claimed tokens wait in a device-local inbox until linkshu holds or
   * settles them; quotes stay listed until adopted; the next poll retries
   * both.
   */
  readonly claim: (
    options: { readonly fast: boolean; readonly pushed: boolean },
    events: NpubCashClaimEvents,
  ) => Promise<boolean>;
}

/** A NIP-98 header for an npub.cash call, signed with the session's nostr key. */
export const makeNpubCashAuthHeader = async (
  nsec: string | null,
  url: string,
  method: string,
  payload?: Record<string, string>,
): Promise<string> => {
  if (!nsec) throw new Error("Missing nsec");
  const secretKey = decodeNsec(nsec);
  if (!secretKey) throw new Error("Invalid nsec");
  return makeNip98AuthHeader(
    payload === undefined ? { url, method } : { url, method, payload },
    secretKey,
    UnixSeconds.make(nowSeconds()),
  );
};

/** Stores the default mint at npub.cash; rejects when the server refuses it. */
export const updateNpubCashMint = async ({
  currentNpub,
  currentNsec,
  mint,
  serverUrl,
}: {
  readonly currentNpub: string | null;
  readonly currentNsec: string | null;
  readonly mint: string;
  readonly serverUrl: string;
}): Promise<void> => {
  if (!currentNpub) throw new Error("Missing npub");
  if (!currentNsec) throw new Error("Missing nsec");
  const cleaned = normalizeMintUrl(mint);
  if (!cleaned) return;
  const url = `${serverUrl}/api/v2/user/mint`;
  const payload = { mint_url: cleaned };
  const response = await fetch(url, {
    method: "PATCH",
    headers: {
      Authorization: await makeNpubCashAuthHeader(
        currentNsec,
        url,
        "PATCH",
        payload,
      ),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error("npub.cash mint update failed");
};

/** The user's npub.cash profile JSON, or null when the server did not answer it. */
export const fetchNpubCashInfo = async (
  serverUrl: string,
  currentNsec: string | null,
  signal: AbortSignal,
): Promise<JsonValue | null> => {
  const url = `${serverUrl}/api/v2/user/info`;
  const response = await fetch(url, {
    method: "GET",
    headers: {
      Authorization: await makeNpubCashAuthHeader(currentNsec, url, "GET"),
    },
    signal,
  });
  if (!response.ok) return null;
  return Schema.decodeUnknownSync(JsonValue)(await response.json());
};

const reportClaimsUnsaved = (server: string, count: number): void => {
  if (!getInspectorEmissionEnabled()) return;
  reportInspectorRows([
    {
      at: Date.now(),
      channel: "cashu",
      tag: "npubCash.claimsUnsaved",
      summary: `storage refused ${count} claimed npub.cash tokens; kept for this session only`,
      links: {},
      context: { server },
      payload: { count },
    },
  ]);
};

const reportUpstreamQuotesListed = (
  server: string,
  listing: UpstreamPaidQuotesListing,
  fresh: readonly UpstreamPaidQuote[],
  since: number | null,
): void => {
  if (!getInspectorEmissionEnabled()) return;
  reportInspectorRows([
    {
      at: Date.now(),
      channel: "cashu",
      tag: "npubCash.upstreamQuotesListed",
      summary: `${new URL(server).host} lists ${listing.paid.length} paid quotes, ${fresh.length} new`,
      links: { quote: fresh.map((quote) => quote.quoteId) },
      context: { server },
      payload: {
        since,
        nextOffset: listing.nextOffset,
        paid: listing.paid.length,
        fresh: fresh.map(({ quoteId, mint, amountSat, locked }) => ({
          quoteId,
          mint,
          amountSat,
          locked,
        })),
      },
    },
  ]);
};

/**
 * The lightning-address quotes this device started to adopt and has not
 * settled in the sweep's ledger. A topup resume can mint such a quote before
 * the sweep does; the sweep, not the topup flow, then records its receipt,
 * and `reported` keeps a restart before the ledger write from announcing it
 * again. An unreported mark stays until the ledger settles its quote, so it
 * holds one entry per quote the sweep began and its mint has not answered
 * definitively; a reported one, which only suppresses a repeat, also goes a
 * day after its quote expired.
 */
export interface NpubCashAdoptingQuotes {
  readonly start: (quote: UpstreamPaidQuote) => void;
  readonly markReported: (mint: string, quoteId: string) => void;
  readonly isReported: (mint: string, quoteId: string) => boolean;
  readonly remove: (mint: string, quoteId: string) => void;
  readonly has: (mint: string, quoteId: string) => boolean;
}

const AdoptingQuote = Schema.Struct({
  quote: Schema.String,
  expiresAt: Schema.NullOr(Schema.Number),
  reported: Schema.Boolean,
});
type AdoptingQuote = typeof AdoptingQuote.Type;

const decodeAdoptingQuotes = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(AdoptingQuote)),
);

/** How long a reported mark outlives its quote's expiry, for a sweep that settles it after a day offline. */
const REPORTED_QUOTE_GRACE_SEC = 24 * 60 * 60;

export const makeNpubCashAdoptingQuotes = (
  kv: KeyValuePort,
  ownerKey: (prefix: string) => string,
): NpubCashAdoptingQuotes => {
  const key = ownerKey(LOCAL_NPUB_CASH_ADOPTING_QUOTES_STORAGE_KEY_PREFIX);
  const entryOf = (mint: string, quoteId: string) =>
    `${normalizeMintUrl(mint)} ${quoteId}`;
  const read = (): ReadonlyArray<AdoptingQuote> => {
    const now = nowSeconds();
    return Option.getOrElse(
      decodeAdoptingQuotes(kv.getItem(key) ?? ""),
      () => [],
    ).filter(
      ({ expiresAt, reported }) =>
        !reported ||
        expiresAt === null ||
        expiresAt + REPORTED_QUOTE_GRACE_SEC > now,
    );
  };
  const find = (mint: string, quoteId: string) =>
    read().find(({ quote }) => quote === entryOf(mint, quoteId));
  const write = (entries: ReadonlyArray<AdoptingQuote>) => {
    if (entries.length === 0) kv.removeItem(key);
    // Refused storage leaves the receipt to whichever call mints the quote, as before the marks.
    else kv.trySetItem(key, JSON.stringify(entries));
  };
  const without = (mint: string, quoteId: string) =>
    read().filter(({ quote }) => quote !== entryOf(mint, quoteId));
  return {
    start: ({ mint, quoteId, expiresAt }) => {
      if (find(mint, quoteId) === undefined)
        write([
          ...read(),
          { quote: entryOf(mint, quoteId), expiresAt, reported: false },
        ]);
    },
    markReported: (mint, quoteId) =>
      write(
        read().map((entry) =>
          entry.quote === entryOf(mint, quoteId)
            ? { ...entry, reported: true }
            : entry,
        ),
      ),
    isReported: (mint, quoteId) => find(mint, quoteId)?.reported === true,
    remove: (mint, quoteId) => {
      if (kv.getItem(key) !== null) write(without(mint, quoteId));
    },
    has: (mint, quoteId) => find(mint, quoteId) !== undefined,
  };
};

/** The session owner's adopting quotes, once the owner is known. */
export const npubCashAdoptingQuotesAtom = Atom.readable((get) =>
  AsyncResult.map(get(ownerStorageAtom), (storage) =>
    makeNpubCashAdoptingQuotes(get(platformAtom).kv, storage.key),
  ),
);

/** The default mint npub.cash last accepted from this device, so a choice is sent there once. */
export const npubCashSyncedMintAtom = Atom.keepAlive(
  Atom.make<string | null>(null),
);

/** Claim state of the page: tokens kept only in memory, and whether a claim runs. */
export interface NpubCashSession {
  inFlight: boolean;
  unsaved: ReadonlyArray<string>;
  readonly offeredCopies: Set<string>;
}

export const makeNpubCashSession = (): NpubCashSession => ({
  inFlight: false,
  unsaved: [],
  offeredCopies: new Set(),
});

// One per page: rebuilding the commands must not drop tokens storage refused.
const npubCashSessionAtom = Atom.keepAlive(
  Atom.readable(() => makeNpubCashSession()),
);

const blockedQuoteMints = Atom.keepAlive(Atom.make<readonly string[]>([]));
export const waitingQuoteMintsAtom = Atom.readable((get) => {
  const trusted = get(trustedMintsAtom);
  const allowTest = get(allowTestMintsAtom);
  return get(blockedQuoteMints).filter(
    (mint) => !trusted.includes(mint) && !isHiddenTestMint(mint, allowTest),
  );
});

export interface NpubCashDeps {
  readonly onBlockedQuote?: (mint: string) => void;
  readonly onSettledQuote?: (mint: string) => void;
  readonly adoptingQuotes: NpubCashAdoptingQuotes;
  readonly allowTestMints: boolean;
  readonly trustsMint: (mint: string) => boolean;
  readonly currentNpub: string | null;
  readonly currentNsec: string | null;
  readonly isWalletBusy: () => boolean;
  readonly kv: KeyValuePort;
  readonly linkshu: Pick<
    LinkshuCommands,
    "adoptPaidCashuQuote" | "readCashuTopupOperation" | "receiveCashuToken"
  >;
  readonly logPaymentEvent: PaymentLog["logPaymentEvent"];
  readonly writePaymentRow: PaymentLog["writePaymentRow"];
  readonly ops: Pick<WalletOps, "runQueuedTask">;
  readonly ownerKey: (prefix: string) => string;
  readonly servers: NpubCashServers;
  readonly session: NpubCashSession;
  readonly withTabLockIfFree: LifecyclePort["withTabLockIfFree"];
}

export const makeNpubCashCommands = (deps: NpubCashDeps): NpubCashCommands => {
  const {
    adoptingQuotes,
    kv,
    linkshu,
    logPaymentEvent,
    ops,
    ownerKey,
    servers,
    session,
    writePaymentRow,
  } = deps;
  const authHeader = (
    url: string,
    method: string,
    payload?: Record<string, string>,
  ) => makeNpubCashAuthHeader(deps.currentNsec, url, method, payload);

  const receivedEvent = (
    payment: NpubCashReceived & {
      readonly unit: string | null;
      readonly note?: string | null;
      readonly details?: JsonValue;
    },
  ): LoggedPaymentEventParams => ({
    direction: "in",
    status: "ok",
    transactionId: transactionIdForOperation(payment.operationId),
    amount: payment.amount,
    fee: null,
    mint: payment.mint,
    unit: payment.unit,
    error: null,
    contactId: null,
    method: payment.method,
    note: payment.note ?? null,
    phase: "receive",
    ...(payment.details === undefined ? {} : { details: payment.details }),
  });

  /** True once the token needs no copy here: received, kept by linkshu or refused for good. */
  const receiveClaimedToken = async (
    tokenText: string,
    events: NpubCashClaimEvents,
  ): Promise<boolean> => {
    const tokenRaw = tokenText.trim();
    if (!tokenRaw) return true;
    const parsed = parseTokenText(tokenRaw);
    return ops.runQueuedTask(async () => {
      try {
        // Left in the inbox: turning test mints back on receives it.
        if (isHiddenTestMint(parsed?.mint ?? null, deps.allowTestMints))
          return false;
        const outcome = await linkshu.receiveCashuToken(tokenRaw, {
          automatic: true,
        });
        if (Result.isFailure(outcome)) {
          const error = outcome.failure;
          // A receive that waited out another one's turn wrote nothing.
          if (error._tag === "CounterLockTimeout") return false;
          // A deferred token is kept by linkshu and received on a later retry.
          if (
            error._tag === "TokenAlreadyKnown" ||
            error._tag === "ReceiveDeferred"
          )
            return true;
          events.onReceiveFailed(walletError(error, "npubCashReceiveFailed"));
          return true;
        }
        const receipt = outcome.success;
        const payment = {
          amount: receipt.amount,
          mint: receipt.mint,
          operationId: receipt.operationId,
          method: "cashu_receive",
          knownTokens: [tokenRaw, receipt.tokenText],
          receipt: {
            id: receipt.operationId,
            mint: receipt.mint,
            amount: receipt.amount,
            unit: receipt.unit,
            proofIds: receipt.proofIds ?? [],
            contactId: null,
          },
        } as const;
        logPaymentEvent(
          receivedEvent({
            ...payment,
            unit: receipt.unit,
            details: { receivedProofIds: [...(receipt.proofIds ?? [])] },
            note: readCashuTokenMemo(receipt.tokenText),
          }),
        );
        events.onReceived(payment);
        return true;
      } catch (error) {
        events.onReceiveFailed(walletError(error, "npubCashReceiveFailed"));
        return false;
      }
    });
  };

  /** Lets go of each token linkshu now holds or settled. */
  const receiveClaims = async (
    inboxKey: string,
    tokens: readonly string[],
    events: NpubCashClaimEvents,
  ) => {
    for (const tokenText of tokens) {
      if (await receiveClaimedToken(tokenText, events)) {
        removeFromClaimInbox(kv, inboxKey, tokenText);
        session.unsaved = session.unsaved.filter(
          (unsaved) => unsaved !== tokenText,
        );
      } else if (
        session.unsaved.includes(tokenText) &&
        !session.offeredCopies.has(tokenText)
      ) {
        session.offeredCopies.add(tokenText);
        events.onUnsaved(tokenText);
      }
    }
  };

  const claimFromLinkyServer = async (): Promise<readonly string[]> => {
    const url = `${servers.serverUrl}/api/v1/claim`;
    const response = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: await authHeader(url, "GET"),
        "X-Linky-Client": "v2",
      },
      signal: AbortSignal.timeout(NPUB_CASH_REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) return [];
    return extractUniqueClaimTokens(
      Schema.decodeUnknownSync(JsonValue)(await response.json()),
    );
  };

  /** Saved claims are received before the server is asked, so a stalled request never holds them back. */
  const collectFromLinkyServer = async (events: NpubCashClaimEvents) => {
    const inboxKey = ownerKey(LOCAL_NPUB_CASH_CLAIM_INBOX_STORAGE_KEY_PREFIX);
    session.unsaved = addToClaimInbox(kv, inboxKey, session.unsaved);
    await receiveClaims(
      inboxKey,
      [...readClaimInbox(kv, inboxKey), ...session.unsaved],
      events,
    );

    const claimed = await claimFromLinkyServer();
    const refused = addToClaimInbox(kv, inboxKey, claimed);
    if (refused.length > 0) {
      reportClaimsUnsaved(servers.serverUrl, refused.length);
      session.unsaved = [
        ...session.unsaved,
        ...refused.filter((token) => !session.unsaved.includes(token)),
      ];
    }
    await receiveClaims(inboxKey, claimed, events);
  };

  /**
   * One quote at a time through the wallet queue. A definitive answer —
   * minted, minted elsewhere, or rejected by the mint — settles the quote in
   * the ledger; a transient one leaves it for the next sweep.
   */
  const adoptUpstreamQuote = async (
    quote: UpstreamPaidQuote,
    events: NpubCashClaimEvents,
  ): Promise<boolean> => {
    // Left in the ledger: turning test mints back on adopts it.
    if (isHiddenTestMint(quote.mint, deps.allowTestMints)) return false;
    if (
      !deps.trustsMint(quote.mint) &&
      !adoptingQuotes.has(quote.mint, quote.quoteId)
    ) {
      deps.onBlockedQuote?.(quote.mint);
      return false;
    }
    // Reported before the app exited ahead of the ledger write.
    if (adoptingQuotes.isReported(quote.mint, quote.quoteId)) return true;
    return adoptOnce(quote, events);
  };

  /**
   * The history row first, which a retry rewrites onto the same row, then the
   * mark, then the announcement: an exit before the mark only repeats the
   * row, one after it loses at most the announcement. False when the row was
   * not written, leaving the quote to the next sweep.
   */
  const reportAdopted = async (
    quote: UpstreamPaidQuote,
    payment: NpubCashReceived,
    events: NpubCashClaimEvents,
  ): Promise<boolean> => {
    const event = receivedEvent({
      ...payment,
      unit: "sat",
      details: { lightningInvoice: quote.invoice },
    });
    if (!(await writePaymentRow(event))) return false;
    adoptingQuotes.markReported(quote.mint, quote.quoteId);
    events.onReceived(payment);
    return true;
  };

  /** A quote an earlier sweep began adopting and a topup resume minted: its receipt is still to report. */
  const mintedByResume = async (quote: UpstreamPaidQuote) => {
    const operation = await linkshu.readCashuTopupOperation(
      quote.mint,
      quote.quoteId,
    );
    return operation?.status === "done" ? operation : null;
  };

  const adoptOnce = async (
    quote: UpstreamPaidQuote,
    events: NpubCashClaimEvents,
  ): Promise<boolean> => {
    const startedEarlier = adoptingQuotes.has(quote.mint, quote.quoteId);
    const outcome = await ops.runQueuedTask(() => {
      adoptingQuotes.start(quote);
      return linkshu.adoptPaidCashuQuote({
        mint: quote.mint,
        quoteId: quote.quoteId,
        amountSat: quote.amountSat,
        invoice: quote.invoice,
        expiresAt: quote.expiresAt,
        locked: quote.locked,
      });
    });
    if (Result.isSuccess(outcome)) {
      const receipt = outcome.success;
      return reportAdopted(
        quote,
        {
          amount: receipt.amount,
          mint: receipt.mint,
          operationId: receipt.operationId,
          method: "lightning_address",
          knownTokens: [receipt.tokenText],
        },
        events,
      );
    }
    const error = outcome.failure;
    if (error._tag === "QuoteAlreadyIssued") {
      const minted = startedEarlier ? await mintedByResume(quote) : null;
      if (minted === null) return true;
      return reportAdopted(
        quote,
        {
          amount: minted.amount,
          mint: minted.mint,
          operationId: minted.id,
          method: "lightning_address",
          knownTokens: [],
        },
        events,
      );
    }
    // Another call of this wallet is minting it; a later sweep settles it.
    if (error._tag === "QuoteInProgress") return false;
    return error._tag === "MintRejected";
  };

  const sweepPaidQuotes =
    (baseUrl: string, ledgerPrefix: string) =>
    async (events: NpubCashClaimEvents) => {
      const ledgerKey = ownerKey(ledgerPrefix);
      const ledger = parseUpstreamQuoteLedger(kv.getItem(ledgerKey));
      const listing = await listUpstreamPaidQuotes({
        baseUrl,
        since: ledger.since,
        offset: ledger.offset,
        makeNip98AuthHeader: authHeader,
      });
      if (listing === null) return;
      const fresh = listing.paid.filter(
        (quote) => !isUpstreamQuoteSettled(ledger, quote.quoteId),
      );
      reportUpstreamQuotesListed(baseUrl, listing, fresh, ledger.since);
      const settled: UpstreamPaidQuote[] = [];
      for (const quote of fresh) {
        if (await adoptUpstreamQuote(quote, events)) settled.push(quote);
      }
      kv.setItem(
        ledgerKey,
        JSON.stringify(
          settleUpstreamQuotes(
            ledger,
            settled,
            listing.nextOffset,
            settled.length < fresh.length,
          ),
        ),
      );
      for (const quote of settled) {
        adoptingQuotes.remove(quote.mint, quote.quoteId);
        deps.onSettledQuote?.(quote.mint);
      }
    };

  return {
    claim: async ({ fast, pushed }, events) => {
      // Not while paying or receiving: a claim response consumed then could
      // skip its tokens.
      if (deps.isWalletBusy()) return false;
      if (!deps.currentNpub || !deps.currentNsec || session.inFlight)
        return false;
      let ran = false;
      try {
        await deps.withTabLockIfFree({
          key: ownerKey(LOCAL_NPUB_CASH_CLAIM_LOCK_STORAGE_KEY_PREFIX),
          ttlMs: CLAIM_LOCK_TTL_MS,
          fn: async () => {
            if (session.inFlight) return;
            const lastAttemptKey = ownerKey(
              LOCAL_NPUB_CASH_CLAIM_LAST_ATTEMPT_STORAGE_KEY_PREFIX,
            );
            const lastAttemptMs = Number(kv.getItem(lastAttemptKey));
            const nowMs = Date.now();
            const minIntervalMs = fast
              ? CLAIM_TOPUP_MIN_INTERVAL_MS
              : CLAIM_IDLE_MIN_INTERVAL_MS;
            if (
              !pushed &&
              Number.isFinite(lastAttemptMs) &&
              lastAttemptMs > 0 &&
              nowMs - lastAttemptMs < minIntervalMs
            )
              return;
            if (!pushed) kv.setItem(lastAttemptKey, String(nowMs));

            session.inFlight = true;
            ran = true;
            try {
              // Each host on its own: one being down must not starve the other.
              for (const collect of [
                collectFromLinkyServer,
                sweepPaidQuotes(
                  servers.serverUrl,
                  LOCAL_NPUB_LINKY_QUOTES_STORAGE_KEY_PREFIX,
                ),
                ...(servers.upstreamUrl === null
                  ? []
                  : [
                      sweepPaidQuotes(
                        servers.upstreamUrl,
                        LOCAL_NPUB_CASH_UPSTREAM_QUOTES_STORAGE_KEY_PREFIX,
                      ),
                    ]),
              ]) {
                try {
                  await collect(events);
                } catch (error) {
                  console.warn("[linky][npubcash] collect failed", error);
                }
              }
            } finally {
              session.inFlight = false;
            }
          },
        });
      } catch {
        // A lock or storage failure skips this poll; the next one retries.
      }
      return ran;
    },
  };
};

/** npub.cash over the session's identity, the linkshu runtime and the wallet queue. */
export const npubCashCommandsAtom = Atom.readable((get) =>
  AsyncResult.map(
    AsyncResult.all({
      linkshu: get(linkshuCommandsAtom),
      paymentLog: get(paymentLogAtom),
      storage: get(ownerStorageAtom),
    }),
    ({ linkshu, paymentLog, storage }) =>
      makeNpubCashCommands({
        adoptingQuotes: makeNpubCashAdoptingQuotes(
          get(platformAtom).kv,
          storage.key,
        ),
        allowTestMints: get(allowTestMintsAtom),
        onSettledQuote: (raw) => {
          const mint = issuerUrl(raw);
          if (mint)
            get.registry.update(blockedQuoteMints, (list) =>
              list.filter((url) => url !== mint),
            );
        },
        onBlockedQuote: (raw) => {
          const mint = issuerUrl(raw);
          if (mint)
            get.registry.update(blockedQuoteMints, (list) =>
              list.includes(mint) ? list : [...list, mint],
            );
        },
        trustsMint: (mint) =>
          get.registry.get(trustedMintsAtom).includes(issuerUrl(mint) ?? ""),
        currentNpub: get(currentNpubAtom),
        currentNsec: get(currentNsecAtom),
        isWalletBusy: () => get.registry.get(walletOpRunningAtom),
        kv: get(platformAtom).kv,
        linkshu,
        logPaymentEvent: paymentLog.logPaymentEvent,
        writePaymentRow: paymentLog.writePaymentRow,
        ops: get(walletOpsAtom),
        ownerKey: storage.key,
        servers: get(platformAtom).config.npubCash,
        session: get(npubCashSessionAtom),
        withTabLockIfFree: get(platformAtom).lifecycle.withTabLockIfFree,
      }),
  ),
);
