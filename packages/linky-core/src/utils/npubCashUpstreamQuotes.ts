import { Schema } from "effect";
import { JsonValue } from "../types/json";
import { NPUB_CASH_REQUEST_TIMEOUT_MS } from "./constants";
import { asRecord, isHttpUrl } from "./validation";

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
  readonly paid: readonly UpstreamPaidQuote[];
  readonly count: number;
  readonly total: number | null;
}

export const UPSTREAM_QUOTES_PAGE_SIZE = 50;
export const UPSTREAM_QUOTE_LOOKBACK_SEC = 10 * 60;
const MAX_PAGES_PER_SWEEP = 20;
const MAX_LEDGER_ENTRIES = 1000;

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
  const list = root && !root.error ? asRecord(root.data)?.quotes : null;
  if (!Array.isArray(list)) return null;
  const paid = list.flatMap((item) => {
    const quote = parseQuote(item);
    return quote ? [quote] : [];
  });
  const total = asRecord(root?.metadata)?.total;
  return {
    paid,
    count: list.length,
    total: typeof total === "number" ? total : null,
  };
};

export const upstreamQuotesRequest = (
  baseUrl: string,
  since: number | null,
  offset: number,
): { readonly signUrl: string; readonly url: string } => {
  const signUrl = `${baseUrl}/api/v2/wallet/quotes`;
  const params = new URLSearchParams({
    limit: String(UPSTREAM_QUOTES_PAGE_SIZE),
    offset: String(offset),
    ...(since === null ? {} : { since: String(since) }),
  });
  return { signUrl, url: `${signUrl}?${params.toString()}` };
};

export interface UpstreamPaidQuotesListing {
  readonly paid: readonly UpstreamPaidQuote[];
  readonly nextOffset: number | null;
}

export const listUpstreamPaidQuotes = async (args: {
  baseUrl: string;
  since: number | null;
  offset: number;
  makeNip98AuthHeader: (url: string, method: string) => Promise<string>;
}): Promise<UpstreamPaidQuotesListing | null> => {
  const paid: UpstreamPaidQuote[] = [];
  let offset = args.offset;
  for (let page = 0; page < MAX_PAGES_PER_SWEEP; page += 1) {
    const req = upstreamQuotesRequest(args.baseUrl, args.since, offset);
    const res = await fetch(req.url, {
      method: "GET",
      headers: {
        Authorization: await args.makeNip98AuthHeader(req.signUrl, "GET"),
      },
      signal: AbortSignal.timeout(NPUB_CASH_REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const parsed = parseUpstreamQuotesPage(
      Schema.decodeUnknownSync(JsonValue)(await res.json()),
    );
    if (!parsed) return null;
    paid.push(...parsed.paid);
    offset += parsed.count;
    if (
      parsed.count < UPSTREAM_QUOTES_PAGE_SIZE ||
      (parsed.total !== null && offset >= parsed.total)
    ) {
      return { paid, nextOffset: null };
    }
  }
  return { paid, nextOffset: offset };
};

export interface SettledUpstreamQuote {
  readonly quoteId: string;
  readonly paidAt: number;
}

export interface UpstreamQuoteLedger {
  readonly since: number | null;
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
    const parsed = asRecord(JSON.parse(raw));
    if (!parsed) return EMPTY_UPSTREAM_QUOTE_LEDGER;
    const settled: SettledUpstreamQuote[] = [];
    if (Array.isArray(parsed.settled)) {
      for (const entry of parsed.settled) {
        const rec = asRecord(entry);
        const quoteId = asTrimmed(rec?.quoteId);
        const paidAt = asPositiveInt(rec?.paidAt);
        if (quoteId && paidAt !== null) settled.push({ quoteId, paidAt });
      }
    }
    return {
      since: asPositiveInt(parsed.since),
      offset: asPositiveInt(parsed.offset) ?? 0,
      settled,
    };
  } catch {
    return EMPTY_UPSTREAM_QUOTE_LEDGER;
  }
};

export const isUpstreamQuoteSettled = (
  ledger: UpstreamQuoteLedger,
  quoteId: string,
): boolean => ledger.settled.some((entry) => entry.quoteId === quoteId);

export const settleUpstreamQuotes = (
  ledger: UpstreamQuoteLedger,
  settled: readonly SettledUpstreamQuote[],
  nextOffset: number | null,
  unresolved: boolean,
): UpstreamQuoteLedger => {
  const all = [...ledger.settled, ...settled];
  const newestPaidAt = Math.max(
    ledger.since === null ? 0 : ledger.since + UPSTREAM_QUOTE_LOOKBACK_SEC,
    ...all.map((entry) => entry.paidAt),
  );
  const since =
    !unresolved && nextOffset === null && newestPaidAt > 0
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
