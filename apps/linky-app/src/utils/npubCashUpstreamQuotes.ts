import { Schema } from "effect";
import { JsonValue } from "@linky-fit/linky-core/types/json";
import { NPUB_CASH_REQUEST_TIMEOUT_MS } from "./npubCashServer";
import { asRecord, isHttpUrl } from "@linky-fit/linky-core/utils/validation";

/**
 * Upstream npubcash-server (v2 API) holds no proofs. It lists the mint quotes
 * it created for the owner's address and which of them were paid; the wallet
 * mints those itself. This is the read side of that sweep: the listing
 * request, its lenient parse, and the cursor/ledger that keeps it idempotent.
 */

export interface UpstreamPaidQuote {
  readonly quoteId: string;
  readonly mint: string;
  readonly amountSat: number;
  readonly invoice: string;
  readonly paidAt: number;
  readonly expiresAt: number | null;
  readonly locked: boolean;
}

export interface UpstreamQuotesPage {
  /** Quotes the server marks PAID, in listing order; malformed entries are skipped. */
  readonly paid: readonly UpstreamPaidQuote[];
  /** Entries in the page, paid or not. */
  readonly count: number;
  readonly total: number | null;
}

/** The server caps `limit` at 50 regardless of what is asked. */
export const UPSTREAM_QUOTES_PAGE_SIZE = 50;
const MAX_PAGES_PER_SWEEP = 20;

const asPositiveInt = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value > 0
    ? value
    : null;

const asTrimmed = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

const parseQuote = (value: JsonValue): UpstreamPaidQuote | null => {
  const quote = asRecord(value);
  if (!quote || quote.state !== "PAID") return null;
  const quoteId = asTrimmed(quote.quoteId);
  const mint = asTrimmed(quote.mintUrl).replace(/\/+$/, "");
  const amountSat = asPositiveInt(quote.amount);
  const invoice = asTrimmed(quote.request);
  const paidAt = asPositiveInt(quote.paidAt);
  if (
    !quoteId ||
    !isHttpUrl(mint) ||
    amountSat === null ||
    !invoice.toLowerCase().startsWith("ln") ||
    paidAt === null
  ) {
    return null;
  }
  return {
    quoteId,
    mint,
    amountSat,
    invoice,
    paidAt,
    expiresAt: asPositiveInt(quote.expiresAt),
    locked: quote.locked === true,
  };
};

export const parseUpstreamQuotesPage = (
  json: JsonValue,
): UpstreamQuotesPage | null => {
  const root = asRecord(json);
  if (!root || root.error) return null;
  const list = asRecord(root.data)?.quotes;
  if (!Array.isArray(list)) return null;
  const paid: UpstreamPaidQuote[] = [];
  for (const item of list) {
    const quote = parseQuote(item);
    if (quote) paid.push(quote);
  }
  const total = asRecord(root.metadata)?.total;
  return {
    paid,
    count: list.length,
    total: typeof total === "number" ? total : null,
  };
};

export interface UpstreamQuotesRequest {
  /** What NIP-98 signs: the server checks the path without the query. */
  readonly signUrl: string;
  readonly url: string;
}

export const upstreamQuotesRequest = (
  baseUrl: string,
  since: number | null,
  offset: number,
): UpstreamQuotesRequest => {
  const signUrl = `${baseUrl}/api/v2/wallet/quotes`;
  const params = new URLSearchParams({
    limit: String(UPSTREAM_QUOTES_PAGE_SIZE),
    offset: String(offset),
  });
  if (since !== null) params.set("since", String(since));
  return { signUrl, url: `${signUrl}?${params.toString()}` };
};

export interface UpstreamPaidQuotesListing {
  readonly paid: readonly UpstreamPaidQuote[];
  /** Where the next sweep resumes when this one hit its page cap; null once the listing ended. */
  readonly nextOffset: number | null;
}

/** Reads the listing newest first from `offset`, at most `MAX_PAGES_PER_SWEEP` pages. */
export const listUpstreamPaidQuotes = async (args: {
  baseUrl: string;
  since: number | null;
  offset: number;
  makeNip98AuthHeader: (url: string, method: string) => Promise<string>;
}): Promise<UpstreamPaidQuotesListing | null> => {
  const paid: UpstreamPaidQuote[] = [];
  let offset = args.offset;
  for (let page = 0; page < MAX_PAGES_PER_SWEEP; page += 1) {
    const request = upstreamQuotesRequest(args.baseUrl, args.since, offset);
    const auth = await args.makeNip98AuthHeader(request.signUrl, "GET");
    const res = await fetch(request.url, {
      method: "GET",
      headers: { Authorization: auth },
      signal: AbortSignal.timeout(NPUB_CASH_REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const parsed = parseUpstreamQuotesPage(
      Schema.decodeUnknownSync(JsonValue)(await res.json()),
    );
    if (parsed === null) return null;
    paid.push(...parsed.paid);
    offset += parsed.count;
    const listingEnded =
      parsed.count === 0 ||
      parsed.count < UPSTREAM_QUOTES_PAGE_SIZE ||
      (parsed.total !== null && offset >= parsed.total);
    if (listingEnded) return { paid, nextOffset: null };
  }
  return { paid, nextOffset: offset };
};

/**
 * The server filters on `paid_at > since`, so the cursor trails the newest
 * settled payment by a lookback: a quote paid in the same second, or listed
 * late, is still returned next time, and the ledger of ids inside the window
 * stops it from being minted twice. Ids older than the window need no ledger.
 */
export const UPSTREAM_QUOTE_LOOKBACK_SEC = 10 * 60;
const MAX_LEDGER_ENTRIES = 1000;

export interface SettledUpstreamQuote {
  readonly quoteId: string;
  readonly paidAt: number;
}

export interface UpstreamQuoteLedger {
  readonly since: number | null;
  /**
   * Entries of the listing since `since` that earlier capped sweeps already
   * read. The listing only grows at its newest end, so resuming here skips
   * nothing unread.
   */
  readonly offset: number;
  readonly settled: readonly SettledUpstreamQuote[];
}

export const EMPTY_UPSTREAM_QUOTE_LEDGER: UpstreamQuoteLedger = {
  since: null,
  offset: 0,
  settled: [],
};

export const parseUpstreamQuoteLedger = (
  raw: string | null,
): UpstreamQuoteLedger => {
  if (!raw) return EMPTY_UPSTREAM_QUOTE_LEDGER;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return EMPTY_UPSTREAM_QUOTE_LEDGER;
    }
    const since = Reflect.get(parsed, "since");
    const offset = asPositiveInt(Reflect.get(parsed, "offset")) ?? 0;
    const list = Reflect.get(parsed, "settled");
    const settled: SettledUpstreamQuote[] = [];
    if (Array.isArray(list)) {
      for (const entry of list) {
        if (typeof entry !== "object" || entry === null) continue;
        const quoteId = asTrimmed(Reflect.get(entry, "quoteId"));
        const paidAt = asPositiveInt(Reflect.get(entry, "paidAt"));
        if (quoteId && paidAt !== null) settled.push({ quoteId, paidAt });
      }
    }
    return { since: asPositiveInt(since), offset, settled };
  } catch {
    return EMPTY_UPSTREAM_QUOTE_LEDGER;
  }
};

export const isUpstreamQuoteSettled = (
  ledger: UpstreamQuoteLedger,
  quoteId: string,
): boolean => ledger.settled.some((entry) => entry.quoteId === quoteId);

/**
 * Records the quotes this sweep finished with. The cursor only moves when
 * the listing was read to its end: on a capped listing the unread pages
 * hold older paid quotes, which the next sweep reads from `nextOffset`.
 * While a listed quote is `unresolved` (a transient failure), neither
 * moves, so the next sweep reads it again.
 */
export const settleUpstreamQuotes = (
  ledger: UpstreamQuoteLedger,
  settled: readonly SettledUpstreamQuote[],
  nextOffset: number | null,
  unresolved: boolean,
): UpstreamQuoteLedger => {
  const listingComplete = !unresolved && nextOffset === null;
  const all = [...ledger.settled, ...settled];
  const newestPaidAt = Math.max(
    ledger.since === null ? 0 : ledger.since + UPSTREAM_QUOTE_LOOKBACK_SEC,
    ...all.map((entry) => entry.paidAt),
  );
  const since =
    listingComplete && newestPaidAt > 0
      ? newestPaidAt - UPSTREAM_QUOTE_LOOKBACK_SEC
      : ledger.since;
  return {
    since,
    offset: unresolved ? ledger.offset : (nextOffset ?? 0),
    settled: all
      .filter((entry) => since === null || entry.paidAt > since)
      .slice(-MAX_LEDGER_ENTRIES),
  };
};
