import { describe, expect, it } from "vitest";
import {
  EMPTY_UPSTREAM_QUOTE_LEDGER,
  isUpstreamQuoteSettled,
  parseUpstreamQuotesPage,
  settleUpstreamQuotes,
  UPSTREAM_QUOTE_LOOKBACK_SEC,
  upstreamQuotesRequest,
} from "./npubCashUpstreamQuotes";

const quote = (overrides: Record<string, unknown> = {}) => ({
  createdAt: 1_700_000_000,
  paidAt: 1_700_000_100,
  expiresAt: 1_700_003_600,
  mintUrl: "https://mint.minibits.cash/Bitcoin/",
  quoteId: "q-1",
  request: "lnbc210n1example",
  amount: 21,
  state: "PAID",
  locked: false,
  ...overrides,
});

describe("parseUpstreamQuotesPage & upstreamQuotesRequest", () => {
  it("keeps paid quotes, normalizes mint url, and builds NIP-98 request", () => {
    const page = parseUpstreamQuotesPage({
      error: false,
      data: {
        quotes: [
          quote(),
          quote({ quoteId: "q-2", state: "ISSUED" }),
          quote({ quoteId: "q-3", state: "INFLIGHT" }),
          quote({ quoteId: "q-4", locked: true, expiresAt: null }),
        ],
      },
      metadata: { total: 7, limit: 50 },
    });
    expect(page).toEqual({
      paid: [
        {
          quoteId: "q-1",
          mint: "https://mint.minibits.cash/Bitcoin",
          amountSat: 21,
          invoice: "lnbc210n1example",
          paidAt: 1_700_000_100,
          expiresAt: 1_700_003_600,
          locked: false,
        },
        {
          quoteId: "q-4",
          mint: "https://mint.minibits.cash/Bitcoin",
          amountSat: 21,
          invoice: "lnbc210n1example",
          paidAt: 1_700_000_100,
          expiresAt: null,
          locked: true,
        },
      ],
      count: 4,
      total: 7,
    });
    expect(
      upstreamQuotesRequest("https://npub.cash", 1_700_000_000, 100),
    ).toEqual({
      signUrl: "https://npub.cash/api/v2/wallet/quotes",
      url: "https://npub.cash/api/v2/wallet/quotes?limit=50&offset=100&since=1700000000",
    });
    expect(upstreamQuotesRequest("https://npub.cash", null, 0).url).toBe(
      "https://npub.cash/api/v2/wallet/quotes?limit=50&offset=0",
    );
  });
});

describe("upstream quote ledger", () => {
  const paidAt = 1_700_000_000;

  it("trails newest payment by lookback and prunes older ids", () => {
    const ledger = settleUpstreamQuotes(
      EMPTY_UPSTREAM_QUOTE_LEDGER,
      [
        { quoteId: "old", paidAt: paidAt - 2 * UPSTREAM_QUOTE_LOOKBACK_SEC },
        { quoteId: "recent", paidAt: paidAt - 60 },
        { quoteId: "newest", paidAt },
      ],
      null,
      false,
    );
    expect(ledger.since).toBe(paidAt - UPSTREAM_QUOTE_LOOKBACK_SEC);
    expect(ledger.settled.map((e) => e.quoteId)).toEqual(["recent", "newest"]);
    expect(isUpstreamQuoteSettled(ledger, "newest")).toBe(true);
    expect(isUpstreamQuoteSettled(ledger, "old")).toBe(false);
  });

  it("holds cursor on capped or unresolved sweeps and advances once complete", () => {
    const ledger = settleUpstreamQuotes(
      { since: paidAt - 3600, offset: 0, settled: [] },
      [{ quoteId: "q", paidAt }],
      1000,
      false,
    );
    expect(ledger).toMatchObject({ since: paidAt - 3600, offset: 1000 });
    expect(isUpstreamQuoteSettled(ledger, "q")).toBe(true);

    const finished = settleUpstreamQuotes(
      ledger,
      [{ quoteId: "older", paidAt: paidAt - 1800 }],
      null,
      false,
    );
    expect(finished).toMatchObject({
      since: paidAt - UPSTREAM_QUOTE_LOOKBACK_SEC,
      offset: 0,
    });

    const resuming = { since: paidAt - 3600, offset: 1000, settled: [] };
    expect(
      settleUpstreamQuotes(resuming, [{ quoteId: "q", paidAt }], 2000, true),
    ).toMatchObject({ since: paidAt - 3600, offset: 1000 });
    expect(settleUpstreamQuotes(resuming, [], null, true)).toMatchObject({
      since: paidAt - 3600,
      offset: 1000,
    });
  });
});
