import { describe, expect, it } from "vitest";
import * as U from "../utils";
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const mo = (a: unknown, b: Record<string, unknown>) =>
  expect(a).toMatchObject(b);
const T = 1_700_000_000;
const LB = U.UPSTREAM_QUOTE_LOOKBACK_SEC;
const quote = (ov: Record<string, unknown> = {}) => ({
  createdAt: T,
  paidAt: T + 100,
  expiresAt: T + 3600,
  mintUrl: "https://mint.minibits.cash/Bitcoin/",
  quoteId: "q-1",
  request: "lnbc210n1example",
  amount: 21,
  state: "PAID",
  locked: false,
  ...ov,
});
describe("parseUpstreamQuotesPage & upstreamQuotesRequest", () => {
  it("keeps paid quotes, normalizes mint url, and builds NIP-98 request", () => {
    const base = {
      mint: "https://mint.minibits.cash/Bitcoin",
      amountSat: 21,
      invoice: "lnbc210n1example",
      paidAt: T + 100,
    };
    const page = U.parseUpstreamQuotesPage({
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
    eq(page, {
      paid: [
        { ...base, quoteId: "q-1", expiresAt: T + 3600, locked: false },
        { ...base, quoteId: "q-4", expiresAt: null, locked: true },
      ],
      count: 4,
      total: 7,
    });
    const url = "https://npub.cash/api/v2/wallet/quotes";
    eq(U.upstreamQuotesRequest("https://npub.cash", T, 100), {
      signUrl: url,
      url: `${url}?limit=50&offset=100&since=${T}`,
    });
    expect(U.upstreamQuotesRequest("https://npub.cash", null, 0).url).toBe(
      `${url}?limit=50&offset=0`,
    );
  });
});
describe("upstream quote ledger", () => {
  it("trails newest payment by lookback and prunes older ids", () => {
    const settled = [
      { quoteId: "old", paidAt: T - 2 * LB },
      { quoteId: "recent", paidAt: T - 60 },
      { quoteId: "newest", paidAt: T },
    ];
    const l = U.settleUpstreamQuotes(
      U.EMPTY_UPSTREAM_QUOTE_LEDGER,
      settled,
      null,
      false,
    );
    expect(l.since).toBe(T - LB);
    eq(
      l.settled.map((e) => e.quoteId),
      ["recent", "newest"],
    );
    expect(U.isUpstreamQuoteSettled(l, "newest")).toBe(true);
    expect(U.isUpstreamQuoteSettled(l, "old")).toBe(false);
  });
  it("holds cursor on capped or unresolved sweeps and advances once complete", () => {
    const start = { since: T - 3600, offset: 0, settled: [] };
    const l = U.settleUpstreamQuotes(
      start,
      [{ quoteId: "q", paidAt: T }],
      1000,
      false,
    );
    mo(l, { since: T - 3600, offset: 1000 });
    expect(U.isUpstreamQuoteSettled(l, "q")).toBe(true);
    const done = U.settleUpstreamQuotes(
      l,
      [{ quoteId: "older", paidAt: T - 1800 }],
      null,
      false,
    );
    mo(done, { since: T - LB, offset: 0 });
    const res = { since: T - 3600, offset: 1000, settled: [] };
    mo(U.settleUpstreamQuotes(res, [{ quoteId: "q", paidAt: T }], 2000, true), {
      since: T - 3600,
      offset: 1000,
    });
    mo(U.settleUpstreamQuotes(res, [], null, true), {
      since: T - 3600,
      offset: 1000,
    });
  });
});
