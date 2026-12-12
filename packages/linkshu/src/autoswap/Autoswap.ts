import { Context, Duration, Effect, Layer, Result, Schema as S } from "effect";
import * as D from "../domain";
import * as Core from "../internal/core";
import * as Quotes from "../internal/quotes";
import { selectSpendableProofs, spendCtxOf } from "../internal/spend";
import { Melt, MeltDraft, type MeltError, type MeltQuote } from "../melt/Melt";
import * as Mints from "../mint/Mints";

export class AutoswapDraft extends S.Class<AutoswapDraft>("AutoswapDraft")({
  sourceMint: D.MintUrl,
  targetMint: D.MintUrl,
  amount: S.optional(D.Amount),
  maxFromSource: S.optional(D.Amount),
}) {}
export interface AutoswapEstimateOptions {
  readonly exact?: boolean;
}
export class AutoswapEstimate extends S.Class<AutoswapEstimate>(
  "AutoswapEstimate",
)({
  sourceMint: D.MintUrl,
  targetMint: D.MintUrl,
  amount: D.Amount,
  lightningFeeReserve: D.NonNegativeAmount,
  inputFee: D.NonNegativeAmount,
  totalFromSource: D.Amount,
}) {}
export class AutoswapReceipt extends S.Class<AutoswapReceipt>(
  "AutoswapReceipt",
)({
  sourceMint: D.MintUrl,
  targetMint: D.MintUrl,
  movedAmount: D.Amount,
  feePaid: D.NonNegativeAmount,
  operationId: D.OperationId,
}) {}
export class AutoswapClaimResult extends S.Class<AutoswapClaimResult>(
  "AutoswapClaimResult",
)({
  quoteId: D.QuoteId,
  targetMint: D.MintUrl,
  status: S.Literals(["claimed", "not-claimable-yet", "dropped"]),
  operationId: D.OperationId,
  amount: S.NullOr(D.Amount),
}) {}
export const AutoswapError = S.Union([
  D.InsufficientFunds,
  D.MaxTotalExceeded,
  D.MintUnreachable,
  D.MintRejected,
  D.PaymentFailed,
  D.PaymentPending,
  D.CounterLockTimeout,
]);
export type AutoswapError = typeof AutoswapError.Type;
export const AutoswapEstimateError = S.Union([
  D.InsufficientFunds,
  D.MintUnreachable,
  D.MintRejected,
]);
export type AutoswapEstimateError = typeof AutoswapEstimateError.Type;
export interface MintMovePlan {
  readonly fromMint: D.MintUrl;
  readonly toMint: D.MintUrl;
  readonly sourceBalance: number;
  readonly targetBalance: number;
  readonly maxBalanceAfterMove: number;
}
export interface PlanMintMoveArgs {
  readonly balances: ReadonlyArray<{
    readonly mint: D.MintUrl;
    readonly amount: number;
  }>;
  readonly toMint: D.MintUrl;
}
/** Plans sweeping the largest other mint's balance into `toMint`. Moves nothing. */
export const planMintMove = ({
  balances,
  toMint,
}: PlanMintMoveArgs): MintMovePlan | null => {
  let targetBalance = 0;
  let src: { mint: D.MintUrl; amount: number } | null = null;
  for (const b of balances) {
    const amount = Number.isFinite(b.amount) && b.amount > 0 ? b.amount : 0;
    if (amount === 0) continue;
    if (b.mint === toMint) targetBalance += amount;
    else if (!src || amount > src.amount) src = { mint: b.mint, amount };
  }
  return src
    ? {
        fromMint: src.mint,
        toMint,
        sourceBalance: src.amount,
        targetBalance,
        maxBalanceAfterMove: targetBalance + src.amount,
      }
    : null;
};
/** Whether `plan` makes `amount` payable when no single mint covers it now. */
export const mintMoveCovers = ({
  plan,
  amount,
  spendable,
}: {
  readonly plan: MintMovePlan | null;
  readonly amount: number;
  readonly spendable: number;
}) =>
  plan !== null &&
  Number.isFinite(amount) &&
  amount > spendable &&
  amount <= plan.maxBalanceAfterMove;
const MAX_ATTEMPTS = 4;
const asErr = (e: MeltError): AutoswapError =>
  e._tag === "QuoteExpired"
    ? new D.PaymentFailed({
        mint: e.mint,
        quoteId: e.quoteId,
        detail: "the source mint's melt quote expired before it was paid",
      })
    : e;
const makeAutoswap = Effect.gen(function* () {
  const deps = yield* Mints.walletDeps;
  const { kv, proofStore, instances, inspector } = deps;
  const melt = yield* Melt;
  const records = Quotes.autoswapRecords(deps);
  const inFlight = Quotes.makeHeldQuotes();
  const claimCtx = (
    wallet: Mints.LoadedWallet,
  ): Quotes.QuoteClaimContext<Quotes.PendingAutoswapClaim> => ({
    kv,
    inspector,
    proofStore,
    wallet,
    reason: "autoswap",
    records,
  });
  const targetQuote = (w: Mints.LoadedWallet, mint: D.MintUrl, amt: number) =>
    Effect.flatMap(
      Mints.mintCall(mint, () => w.createMintQuoteBolt11(amt)),
      (r) => Quotes.decodeMintQuote(mint, r),
    );
  const quoteSrcMelt = (d: AutoswapDraft, invoice: D.Bolt11Invoice) =>
    melt.quote(new MeltDraft({ mint: d.sourceMint, invoice })).pipe(
      Effect.catchTags({
        PaymentFailed: Effect.die,
        PaymentPending: Effect.die,
        QuoteExpired: Effect.die,
        CounterLockTimeout: Effect.die,
        MaxTotalExceeded: Effect.die,
      }),
    );
  const sourceCost = (q: MeltQuote) =>
    Effect.gen(function* () {
      const src = yield* instances.get(q.mint, Core.sat);
      const worthy = Mints.proofsWorthSpending(
        src,
        (yield* Core.availableAt(proofStore, q.mint)).map(Core.toDomainProof),
      );
      const ins = Mints.feeInclusiveTotal(src, q.amount + q.feeReserve);
      return ins + Mints.selectionInputFee(src, worthy, ins);
    });
  const awaitClaimable = (
    w: Mints.LoadedWallet,
    p: Quotes.PendingAutoswapClaim,
  ) =>
    Effect.gen(function* () {
      let last: string | null = null;
      const st = yield* Core.pollUntil(
        Effect.map(Quotes.checkMintQuote(w, p), (q) => {
          if (q.state !== last)
            Quotes.emitQuoteState(inspector, "autoswap", p, (last = q.state));
          return q.state;
        }),
        {
          attempts: 6,
          interval: Duration.millis(500),
          settled: (s) => s !== Quotes.QUOTE_UNPAID,
        },
      );
      if (st === Quotes.QUOTE_UNPAID)
        return yield* new D.PaymentFailed({
          mint: p.mint,
          quoteId: p.quoteId,
          detail:
            "the melt settled but the target mint still reports its quote unpaid; the pending claim resumes it",
        });
      return yield* Quotes.claimMintQuote(claimCtx(w), p);
    });
  const swapAmount = (
    d: AutoswapDraft,
    target: Mints.LoadedWallet,
    keysetId: D.KeysetId,
    amount: number,
    inputFee: number,
    maxFromSource: number | undefined,
    prepared?: Quotes.DecodedMintQuote,
  ): Effect.Effect<
    Result.Result<AutoswapReceipt, D.InsufficientFunds>,
    AutoswapError
  > =>
    Effect.gen(function* () {
      const q = prepared ?? (yield* targetQuote(target, d.targetMint, amount));
      const held = { mint: d.targetMint, quoteId: q.quoteId };
      return yield* Effect.acquireUseRelease(
        Effect.sync(() => inFlight.hold(held)),
        () =>
          Effect.gen(function* () {
            let meltDraft = new MeltDraft({
              mint: d.sourceMint,
              invoice: q.invoice,
            });
            if (maxFromSource !== undefined) {
              const mq = yield* melt
                .quote(meltDraft)
                .pipe(Effect.mapError(asErr));
              const maxTotal = yield* sourceCost(mq);
              if (maxTotal > maxFromSource)
                return Result.fail(
                  new D.InsufficientFunds({
                    mint: d.sourceMint,
                    required: D.Amount.make(Math.max(maxTotal - inputFee, 1)),
                    available: D.NonNegativeAmount.make(maxFromSource),
                  }),
                );
              meltDraft = new MeltDraft({
                mint: d.sourceMint,
                invoice: q.invoice,
                quoteId: mq.quoteId,
                maxTotal: D.Amount.make(maxFromSource),
              });
            }
            const rec = yield* records.create({
              quoteId: q.quoteId,
              mint: d.targetMint,
              unit: Core.sat,
              keysetId,
              amount: D.Amount.make(amount),
              invoice: q.invoice,
              sourceMint: d.sourceMint,
              expiresAt: q.expiresAt,
              createdAt: D.UnixSeconds.make(yield* Core.nowSeconds),
              counter: null,
            });
            Quotes.emitQuoteState(inspector, "autoswap", rec, q.state);
            const paid = yield* Effect.result(melt.melt(meltDraft));
            if (Result.isFailure(paid)) {
              const e = paid.failure;
              if (e._tag === "InsufficientFunds") {
                yield* records.settle(rec, "failed");
                return Result.fail(e);
              }
              if (
                maxFromSource !== undefined &&
                e._tag === "MaxTotalExceeded"
              ) {
                yield* records.settle(rec, "failed");
                return yield* e;
              }
              return yield* Effect.fail(asErr(e));
            }
            const claimed = yield* awaitClaimable(target, rec);
            return Result.succeed(
              new AutoswapReceipt({
                sourceMint: d.sourceMint,
                targetMint: d.targetMint,
                movedAmount: claimed.amount,
                feePaid: paid.success.feePaid,
                operationId: claimed.operationId,
              }),
            );
          }),
        () => inFlight.release(held),
      );
    });
  const priceMove = (
    d: AutoswapDraft,
    target: Mints.LoadedWallet,
    amount: number,
  ): Effect.Effect<AutoswapEstimate, AutoswapEstimateError> =>
    Effect.gen(function* () {
      const mq = yield* quoteSrcMelt(
        d,
        (yield* targetQuote(target, d.targetMint, amount)).invoice,
      );
      const total = yield* sourceCost(mq);
      return new AutoswapEstimate({
        sourceMint: d.sourceMint,
        targetMint: d.targetMint,
        amount: D.Amount.make(amount),
        lightningFeeReserve: mq.feeReserve,
        inputFee: D.NonNegativeAmount.make(total - mq.amount - mq.feeReserve),
        totalFromSource: D.Amount.make(total),
      });
    });
  const resOf = (
    p: Quotes.PendingAutoswapClaim,
    status: AutoswapClaimResult["status"],
    c: Quotes.ClaimedQuote | null = null,
  ) =>
    new AutoswapClaimResult({
      quoteId: p.quoteId,
      targetMint: p.mint,
      status,
      operationId: p.id,
      amount: c?.amount ?? null,
    });
  const expOrKeep = (p: Quotes.PendingAutoswapClaim) =>
    Effect.flatMap(Core.nowSeconds, (now) =>
      now > records.deadlineOf(p)
        ? Effect.as(records.settle(p, "failed"), resOf(p, "dropped"))
        : Effect.succeed(resOf(p, "not-claimable-yet")),
    );
  const resumeOne = (p: Quotes.PendingAutoswapClaim) =>
    Effect.gen(function* () {
      const w = yield* instances.get(p.mint, p.unit);
      const { state } = yield* Quotes.checkMintQuote(w, p);
      Quotes.emitQuoteState(inspector, "autoswap", p, state);
      if (state === Quotes.QUOTE_UNPAID) return yield* expOrKeep(p);
      return yield* Quotes.claimMintQuote(claimCtx(w), p).pipe(
        Effect.map((c) => resOf(p, "claimed", c)),
        Effect.catch((e) =>
          e._tag === "MintRejected"
            ? expOrKeep(p)
            : Effect.succeed(resOf(p, "not-claimable-yet")),
        ),
      );
    }).pipe(Effect.catch(() => Effect.succeed(resOf(p, "not-claimable-yet"))));
  return {
    claim: (d: AutoswapDraft): Effect.Effect<AutoswapReceipt, AutoswapError> =>
      Effect.gen(function* () {
        const src = yield* instances.get(d.sourceMint, Core.sat);
        const target = yield* instances.get(d.targetMint, Core.sat);
        const ksId = yield* Mints.boundKeysetId(d.targetMint, target);
        const selSrc = selectSpendableProofs(
          spendCtxOf(deps, src, d.sourceMint, "autoswap"),
        );
        const max = d.maxFromSource;
        const feeOf = (
          ps: ReadonlyArray<Parameters<typeof Core.toDomainProof>[0]>,
          amt: number,
        ) =>
          max === undefined
            ? Mints.inputFeeAllowance(src, ps.length)
            : Mints.selectionInputFee(src, ps.map(Core.toDomainProof), amt);
        if (d.amount !== undefined) {
          const [sel, q] = yield* Effect.all(
            [selSrc, targetQuote(target, d.targetMint, d.amount)],
            { concurrency: 2 },
          );
          const fee = feeOf(sel.spendable, d.amount);
          if (d.amount + fee > sel.available)
            return yield* new D.InsufficientFunds({
              mint: d.sourceMint,
              required: D.Amount.make(d.amount + fee),
              available: D.NonNegativeAmount.make(sel.available),
            });
          return yield* Effect.fromResult(
            yield* swapAmount(d, target, ksId, d.amount, fee, max, q),
          );
        }
        const sel = yield* selSrc;
        const budget =
          max === undefined ? sel.available : Math.min(sel.available, max);
        const fee = feeOf(sel.spendable, budget);
        let amt = budget - fee;
        let shortfall: D.InsufficientFunds | null = null;
        for (let i = 0; i < MAX_ATTEMPTS && amt > 0; i += 1) {
          const res = yield* swapAmount(d, target, ksId, amt, fee, max);
          if (Result.isSuccess(res)) return res.success;
          shortfall = res.failure;
          amt = Math.min(
            res.failure.available - (res.failure.required - amt) - fee,
            amt - 1,
          );
        }
        return yield* shortfall ??
          new D.InsufficientFunds({
            mint: d.sourceMint,
            required: D.Amount.make(Math.max(fee, 1)),
            available: D.NonNegativeAmount.make(budget),
          });
      }).pipe(
        Core.inspectOperation(inspector, "autoswap.claim", {
          sourceMint: d.sourceMint,
          targetMint: d.targetMint,
          amount: d.amount ?? null,
        }),
      ),
    estimate: (
      d: AutoswapDraft,
      opts?: AutoswapEstimateOptions,
    ): Effect.Effect<AutoswapEstimate, AutoswapEstimateError> =>
      Effect.gen(function* () {
        const src = yield* instances.get(d.sourceMint, Core.sat);
        const target = yield* instances.get(d.targetMint, Core.sat);
        const cands = yield* Core.availableAt(proofStore, d.sourceMint);
        const short = (req: number, avail: number) =>
          new D.InsufficientFunds({
            mint: d.sourceMint,
            required: D.Amount.make(req),
            available: D.NonNegativeAmount.make(avail),
          });
        if (opts?.exact !== true) {
          const avail = Core.totalAmount(cands);
          const fee = Mints.inputFeeAllowance(src, cands.length);
          const amt = d.amount ?? avail - fee;
          if (amt <= 0 || amt + fee > avail)
            return yield* short(Math.max(amt, 1) + fee, avail);
          const mq = yield* quoteSrcMelt(
            d,
            (yield* targetQuote(target, d.targetMint, amt)).invoice,
          );
          return new AutoswapEstimate({
            sourceMint: d.sourceMint,
            targetMint: d.targetMint,
            amount: D.Amount.make(amt),
            lightningFeeReserve: mq.feeReserve,
            inputFee: D.NonNegativeAmount.make(fee),
            totalFromSource: D.Amount.make(amt + mq.feeReserve + fee),
          });
        }
        const spendable = Core.totalAmount(
          Mints.proofsWorthSpending(src, cands.map(Core.toDomainProof)),
        );
        const amt = d.amount ?? spendable;
        if (amt <= 0 || amt > spendable)
          return yield* short(Math.max(amt, 1), spendable);
        if (d.amount !== undefined) return yield* priceMove(d, target, amt);
        const fits = (p: AutoswapEstimate) => p.totalFromSource <= spendable;
        let over = yield* priceMove(d, target, spendable);
        if (fits(over)) return over;
        let fit: AutoswapEstimate;
        for (let i = 1; ; i += 1) {
          const next = over.amount - (over.totalFromSource - spendable);
          if (next <= 0 || i >= MAX_ATTEMPTS)
            return yield* short(over.totalFromSource, spendable);
          const priced: AutoswapEstimate = yield* priceMove(d, target, next);
          if (fits(priced)) {
            fit = priced;
            break;
          }
          over = priced;
        }
        while (over.amount - fit.amount > 1) {
          const priced: AutoswapEstimate = yield* priceMove(
            d,
            target,
            Math.floor((fit.amount + over.amount) / 2),
          );
          if (fits(priced)) fit = priced;
          else over = priced;
        }
        return fit;
      }).pipe(
        Core.inspectOperation(inspector, "autoswap.estimate", {
          sourceMint: d.sourceMint,
          targetMint: d.targetMint,
          amount: d.amount ?? null,
        }),
      ),
    resumePendingClaims: Effect.flatMap(records.readAll, (listed) =>
      Effect.map(
        Effect.forEach(listed, (item) =>
          inFlight.holding(
            item,
            Effect.flatMap(records.read(item.mint, item.quoteId), (p) =>
              p ? Effect.map(resumeOne(p), (r) => [r]) : Effect.succeed([]),
            ),
            Effect.succeed([]),
          ),
        ),
        (rs): ReadonlyArray<AutoswapClaimResult> => rs.flat(),
      ),
    ).pipe(
      Core.inspectOperation(inspector, "autoswap.resumePendingClaims", {}),
    ),
  } as const;
});
/** Moves funds between mints via Lightning with crash-resumable target claims. */
export class Autoswap extends Context.Service<Autoswap>()("linkshu/Autoswap", {
  make: makeAutoswap,
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide([Mints.WalletInstances.layer, Melt.layer]),
  );
}
