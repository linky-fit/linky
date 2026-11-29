import {
  Amount,
  AutoswapClaimResult,
  Bolt11Invoice,
  MintUrl,
  OperationId,
  QuoteAlreadyIssued,
  QuoteId,
  TokenText,
  TopupQuote,
  TopupReceipt,
  type TopupError,
} from "@linky-fit/linkshu";
import type { CashuTopupHandle } from "@linky-fit/linky-core/state/linkshu/commands";
import { Result } from "effect";
import { describe, expect, it, vi } from "vitest";
import { guardResumes } from "./guardResumes";

const MINT = MintUrl.make("https://mint.example");

/**
 * linkshu's topup as the reviewer saw it: each start or resume starts a
 * watcher per pending quote; once the invoice is paid the first watcher mints
 * and every other one finds the quote issued and closes it `failed`.
 */
const fakeTopups = () => {
  const status = new Map<string, "pending" | "done" | "failed">();
  const watchers = new Map<string, number>();
  const payments: Array<() => void> = [];
  const watcherOf = (quoteId: QuoteId): CashuTopupHandle => {
    watchers.set(quoteId, (watchers.get(quoteId) ?? 0) + 1);
    const quote = new TopupQuote({
      quoteId,
      mint: MINT,
      amount: Amount.make(21),
      invoice: Bolt11Invoice.make(`lnbc-${quoteId}`),
      expiresAt: null,
      locked: false,
    });
    const completion = new Promise<Result.Result<TopupReceipt, TopupError>>(
      (resolve) =>
        payments.push(() => {
          if (status.get(quoteId) === "pending") {
            status.set(quoteId, "done");
            resolve(
              Result.succeed(
                new TopupReceipt({
                  operationId: OperationId.make(`op-${quoteId}`),
                  tokenText: TokenText.make("cashuA"),
                  mint: MINT,
                  amount: Amount.make(21),
                  quoteId,
                }),
              ),
            );
          } else {
            status.set(quoteId, "failed");
            resolve(
              Result.fail(new QuoteAlreadyIssued({ quoteId, mint: MINT })),
            );
          }
        }),
    );
    return { quote, completion };
  };
  let next = 0;
  return {
    status,
    watchers,
    pay: () => payments.splice(0).forEach((pay) => pay()),
    commands: {
      startCashuTopup: async () => {
        const quoteId = QuoteId.make(`quote-${++next}`);
        status.set(quoteId, "pending");
        return Result.succeed(watcherOf(quoteId));
      },
      resumePendingCashuTopups: async () =>
        [...status]
          .filter(([, state]) => state === "pending")
          .map(([quoteId]) => watcherOf(QuoteId.make(quoteId))),
      resumePendingCashuAutoswapClaims: vi.fn(
        async (): Promise<ReadonlyArray<AutoswapClaimResult>> => [],
      ),
    },
  };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("guardResumes", () => {
  it("leaves one watcher on a quote still pending across foreground resumes, and mints it once", async () => {
    const mint = fakeTopups();
    const guarded = guardResumes(mint.commands);
    await guarded.startCashuTopup({ amountSat: 21, mint: MINT });
    await guarded.resumePendingCashuTopups();
    await guarded.resumePendingCashuTopups();
    expect(mint.watchers.get("quote-1")).toBe(1);
    mint.pay();
    await settle();
    expect(mint.status.get("quote-1")).toBe("done");
  });

  it("does not resume a quote an earlier resume still watches", async () => {
    const mint = fakeTopups();
    mint.status.set("quote-left", "pending");
    const guarded = guardResumes(mint.commands);
    await Promise.all([
      guarded.resumePendingCashuTopups(),
      guarded.resumePendingCashuTopups(),
    ]);
    await guarded.resumePendingCashuTopups();
    expect(mint.watchers.get("quote-left")).toBe(1);
  });

  it("resumes pending quotes again once no watcher runs", async () => {
    const mint = fakeTopups();
    const guarded = guardResumes(mint.commands);
    await guarded.startCashuTopup({ amountSat: 21, mint: MINT });
    mint.pay();
    await settle();
    mint.status.set("quote-other-device", "pending");
    await guarded.resumePendingCashuTopups();
    expect(mint.watchers.get("quote-other-device")).toBe(1);
  });

  it("runs one autoswap resume at a time", async () => {
    const mint = fakeTopups();
    const guarded = guardResumes(mint.commands);
    await Promise.all([
      guarded.resumePendingCashuAutoswapClaims(),
      guarded.resumePendingCashuAutoswapClaims(),
    ]);
    await guarded.resumePendingCashuAutoswapClaims();
    expect(
      mint.commands.resumePendingCashuAutoswapClaims,
    ).toHaveBeenCalledTimes(2);
  });
});
