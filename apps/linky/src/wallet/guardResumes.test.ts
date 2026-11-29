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
import { guardResumes, type GuardedCommands } from "./guardResumes";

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
  const crashes: Array<() => void> = [];
  let startGate = Promise.resolve();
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
      (resolve, reject) => {
        crashes.push(() => reject(new Error("runtime shut down")));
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
        });
      },
    );
    return { quote, completion };
  };
  let next = 0;
  return {
    status,
    watchers,
    pay: () => payments.splice(0).forEach((pay) => pay()),
    crash: () => crashes.splice(0).forEach((crash) => crash()),
    /** The next start persists its quote and returns its handle only once released. */
    holdNextStart: () => {
      let release = () => {};
      startGate = new Promise((resolve) => {
        release = resolve;
      });
      return release;
    },
    commands: {
      startCashuTopup: async () => {
        const quoteId = QuoteId.make(`quote-${++next}`);
        status.set(quoteId, "pending");
        await startGate;
        return Result.succeed(watcherOf(quoteId));
      },
      resumePendingCashuTopups: vi.fn(async () =>
        [...status]
          .filter(([, state]) => state === "pending")
          .map(([quoteId]) => watcherOf(QuoteId.make(quoteId))),
      ),
      resumePendingCashuAutoswapClaims: vi.fn(
        async (): Promise<ReadonlyArray<AutoswapClaimResult>> => [],
      ),
    },
  };
};

const readyGuard = (commands: GuardedCommands) => {
  const guard = guardResumes(commands);
  guard.setReady(true);
  return guard;
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("guardResumes", () => {
  it("leaves one watcher on a quote still pending across foreground resumes, and mints it once", async () => {
    const mint = fakeTopups();
    const { commands } = readyGuard(mint.commands);
    await commands.startCashuTopup({ amountSat: 21, mint: MINT });
    void commands.resumePendingCashuTopups();
    void commands.resumePendingCashuTopups();
    await settle();
    expect(mint.watchers.get("quote-1")).toBe(1);
    mint.pay();
    await settle();
    expect(mint.status.get("quote-1")).toBe("done");
    expect(mint.watchers.get("quote-1")).toBe(1);
  });

  it("does not resume a quote an earlier resume still watches", async () => {
    const mint = fakeTopups();
    mint.status.set("quote-left", "pending");
    const { commands } = readyGuard(mint.commands);
    void commands.resumePendingCashuTopups();
    void commands.resumePendingCashuTopups();
    await settle();
    void commands.resumePendingCashuTopups();
    await settle();
    expect(mint.watchers.get("quote-left")).toBe(1);
  });

  it("resumes pending quotes again once no watcher runs", async () => {
    const mint = fakeTopups();
    const { commands } = readyGuard(mint.commands);
    await commands.startCashuTopup({ amountSat: 21, mint: MINT });
    mint.pay();
    await settle();
    mint.status.set("quote-other-device", "pending");
    await commands.resumePendingCashuTopups();
    expect(mint.watchers.get("quote-other-device")).toBe(1);
  });

  it("starts no second watcher for a resume between a topup being persisted and its handle arriving", async () => {
    const mint = fakeTopups();
    const { commands } = readyGuard(mint.commands);
    const release = mint.holdNextStart();
    const started = commands.startCashuTopup({ amountSat: 21, mint: MINT });
    await settle();
    void commands.resumePendingCashuTopups();
    await settle();
    release();
    await started;
    expect(mint.watchers.get("quote-1")).toBe(1);
    mint.pay();
    await settle();
    expect(mint.status.get("quote-1")).toBe("done");
  });

  it("watches a pending quote a resume skipped once the watched quote ends, without another resume request", async () => {
    const mint = fakeTopups();
    const { commands } = readyGuard(mint.commands);
    await commands.startCashuTopup({ amountSat: 21, mint: MINT });
    mint.status.set("quote-other-device", "pending");
    const resumed = commands.resumePendingCashuTopups();
    await settle();
    expect(mint.watchers.get("quote-other-device")).toBeUndefined();
    mint.pay();
    expect((await resumed).map(({ quote }) => quote.quoteId)).toEqual([
      "quote-other-device",
    ]);
    mint.pay();
    await settle();
    expect(mint.watchers.get("quote-1")).toBe(1);
    expect(mint.watchers.get("quote-other-device")).toBe(1);
    expect(mint.status.get("quote-1")).toBe("done");
    expect(mint.status.get("quote-other-device")).toBe("done");
  });

  it("runs no follow-up resume once the owner is no longer ready", async () => {
    const mint = fakeTopups();
    const guard = readyGuard(mint.commands);
    await guard.commands.startCashuTopup({ amountSat: 21, mint: MINT });
    mint.status.set("quote-other-device", "pending");
    const resumed = guard.commands.resumePendingCashuTopups();
    guard.setReady(false);
    mint.pay();
    expect(await resumed).toEqual([]);
    expect(mint.commands.resumePendingCashuTopups).not.toHaveBeenCalled();
  });

  it("stays able to resume after a start or a watcher throws", async () => {
    const mint = fakeTopups();
    const { commands } = readyGuard({
      ...mint.commands,
      startCashuTopup: async () => {
        throw new Error("mint went away");
      },
    });
    await expect(
      commands.startCashuTopup({ amountSat: 21, mint: MINT }),
    ).rejects.toThrow();
    mint.status.set("quote-left", "pending");
    await commands.resumePendingCashuTopups();
    expect(mint.watchers.get("quote-left")).toBe(1);

    const resumed = commands.resumePendingCashuTopups();
    mint.crash();
    await resumed;
    expect(mint.watchers.get("quote-left")).toBe(2);
  });

  it("follows an autoswap pass with one more pass however many resumes it was asked for", async () => {
    const passes: Array<(results: ReadonlyArray<AutoswapClaimResult>) => void> =
      [];
    const resumeAutoswaps = vi.fn(
      () =>
        new Promise<ReadonlyArray<AutoswapClaimResult>>((resolve) => {
          passes.push(resolve);
        }),
    );
    const { commands } = readyGuard({
      ...fakeTopups().commands,
      resumePendingCashuAutoswapClaims: resumeAutoswaps,
    });
    void commands.resumePendingCashuAutoswapClaims();
    const followUps = [
      commands.resumePendingCashuAutoswapClaims(),
      commands.resumePendingCashuAutoswapClaims(),
      commands.resumePendingCashuAutoswapClaims(),
    ];
    expect(resumeAutoswaps).toHaveBeenCalledTimes(1);
    passes[0]?.([]);
    await settle();
    expect(resumeAutoswaps).toHaveBeenCalledTimes(2);
    passes[1]?.([]);
    await Promise.all(followUps);
    await settle();
    expect(resumeAutoswaps).toHaveBeenCalledTimes(2);
  });
});
