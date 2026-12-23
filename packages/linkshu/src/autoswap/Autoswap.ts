import { Context, Duration, Effect, Layer, Result } from "effect";
import { InsufficientFunds, PaymentFailed } from "../domain/errors";
import type { MintRejected, MintUnreachable } from "../domain/errors";
import { Amount, NonNegativeAmount, UnixSeconds } from "../domain/primitives";
import type { Bolt11Invoice, MintUrl, QuoteId } from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import { makeHeldQuotes } from "../internal/heldQuotes";
import { inspectOperationWith } from "../internal/operations";
import { pollUntil } from "../internal/poll";
import {
  checkMintQuote,
  claimMintQuote,
  QUOTE_PAID,
  QUOTE_UNPAID,
} from "../internal/quoteClaim";
import type { ClaimedQuote, QuoteClaimContext } from "../internal/quoteClaim";
import { decodeMintQuote, emitQuoteState } from "../internal/quotes";
import type { DecodedMintQuote } from "../internal/quotes";
import {
  availableProofsAt,
  toDomainProof,
  totalAmount,
} from "../internal/proofs";
import { selectSpendableProofs } from "../internal/spend";
import type { SpendSelection } from "../internal/spend";
import { nowSeconds } from "../internal/time";
import { sat } from "../internal/units";
import { Melt } from "../melt/Melt";
import { MeltDraft } from "../melt/domain";
import type { MeltError, MeltQuote, MeltReceipt } from "../melt/domain";
import {
  feeInclusiveTotal,
  inputFeeAllowance,
  proofsWorthSpending,
  selectionInputFee,
} from "../mint/internal/keysetFees";
import {
  boundKeysetId,
  classifyMintError,
  WalletInstances,
} from "../mint/internal/WalletInstances";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import { KeyValueStore } from "../ports/KeyValueStore";
import { OperationStore } from "../ports/OperationStore";
import { ProofStore } from "../ports/ProofStore";
import {
  AutoswapClaimResult,
  AutoswapEstimate,
  AutoswapReceipt,
} from "./domain";
import type {
  AutoswapDraft,
  AutoswapError,
  AutoswapEstimateError,
  AutoswapEstimateOptions,
} from "./domain";
import { autoswapRecords } from "./internal/autoswapRecords";
import type { PendingAutoswapClaim } from "./internal/autoswapRecords";

/**
 * Attempts at sizing the swap. Every failed one only costs an unpaid mint
 * quote: the melt prices itself before it touches a proof.
 */
const MAX_AMOUNT_ATTEMPTS = 4;
/** The melt settled, so the target's quote flips within a poll or two. */
const CLAIM_POLL_ATTEMPTS = 6;
const CLAIM_POLL_INTERVAL = Duration.millis(500);

/** Melt failures wearing autoswap's error union. */
const asAutoswapError = (error: MeltError): AutoswapError =>
  error._tag === "QuoteExpired"
    ? new PaymentFailed({
        mint: error.mint,
        quoteId: error.quoteId,
        detail: "the source mint's melt quote expired before it was paid",
      })
    : error;

/**
 * Consolidating a foreign mint's balance into the main mint: quote a topup at
 * the target, melt the source balance against that invoice (stepping the
 * amount down on shortage), persist the claim before touching proofs, then
 * mint at the target. Pending claims survive crashes and are drained by
 * `resumePendingClaims`, which mints deterministically off the persisted
 * counter slots so an interrupted claim never mints twice. When to trigger a
 * swap (thresholds, debounce, opt-in) stays caller policy.
 */
export class Autoswap extends Context.Service<Autoswap>()("linkshu/Autoswap", {
  make: Effect.gen(function* () {
    const kv = yield* KeyValueStore;
    const proofStore = yield* ProofStore;
    const operationStore = yield* OperationStore;
    const instances = yield* WalletInstances;
    const melt = yield* Melt;
    const inspector = yield* Inspector.orNoop;
    const records = autoswapRecords({ kv, operationStore, inspector });
    /** Claims a fiber of this runtime is working on: one at a time per quote. */
    const inFlight = makeHeldQuotes();

    const claimContext = (
      wallet: LoadedWallet,
    ): QuoteClaimContext<PendingAutoswapClaim> => ({
      kv,
      inspector,
      proofStore,
      operationStore,
      wallet,
      reason: "autoswap",
      records,
    });

    const createTargetQuote = (
      wallet: LoadedWallet,
      mint: MintUrl,
      amount: number,
    ): Effect.Effect<DecodedMintQuote, MintUnreachable | MintRejected> =>
      Effect.flatMap(
        Effect.tryPromise({
          try: () => wallet.createMintQuoteBolt11(amount),
          catch: (error) => classifyMintError(mint, error),
        }),
        (raw) => decodeMintQuote(mint, raw),
      );

    /**
     * The melt settled at the source, so the target mint sees the payment
     * within a poll or two. Until it does the record stays: `resumePending`
     * claims it later rather than this call minting against an unpaid quote.
     */
    const awaitClaimable = (
      wallet: LoadedWallet,
      pending: PendingAutoswapClaim,
    ): Effect.Effect<ClaimedQuote, AutoswapError> =>
      Effect.gen(function* () {
        let lastState: string | null = null;
        const pollState = Effect.map(
          checkMintQuote(wallet, pending),
          (quote) => {
            if (quote.state !== lastState) {
              lastState = quote.state;
              emitQuoteState(inspector, "autoswap", pending, quote.state);
            }
            return quote.state;
          },
        );
        const state = yield* pollUntil(pollState, {
          attempts: CLAIM_POLL_ATTEMPTS,
          interval: CLAIM_POLL_INTERVAL,
          settled: (state) => state !== QUOTE_UNPAID,
        });
        if (state === QUOTE_UNPAID) {
          return yield* new PaymentFailed({
            mint: pending.mint,
            quoteId: pending.quoteId,
            detail:
              "the melt settled but the target mint still reports its quote unpaid; the pending claim resumes it",
          });
        }
        return yield* claimMintQuote(claimContext(wallet), pending);
      });

    /** Records the claim on `quote`, before the melt can pay its invoice. */
    const recordClaim = (
      draft: AutoswapDraft,
      keysetId: PendingAutoswapClaim["keysetId"],
      amount: number,
      quote: DecodedMintQuote,
    ) =>
      Effect.gen(function* () {
        const record = yield* records.create({
          quoteId: quote.quoteId,
          mint: draft.targetMint,
          unit: sat,
          keysetId,
          amount: Amount.make(amount),
          invoice: quote.invoice,
          sourceMint: draft.sourceMint,
          sourceOperationId: draft.sourceOperationId,
          expiresAt: quote.expiresAt,
          createdAt: UnixSeconds.make(yield* nowSeconds),
          counter: null,
        });
        emitQuoteState(inspector, "autoswap", record, quote.state);
        return record;
      });

    /** The melt paid `record`'s invoice: mints at the target once it sees the payment. */
    const claimPaid = (
      draft: AutoswapDraft,
      target: LoadedWallet,
      record: PendingAutoswapClaim,
      paid: MeltReceipt,
    ): Effect.Effect<AutoswapReceipt, AutoswapError> =>
      Effect.map(
        awaitClaimable(target, record),
        (claimed) =>
          new AutoswapReceipt({
            sourceMint: draft.sourceMint,
            targetMint: draft.targetMint,
            movedAmount: claimed.amount,
            feePaid: paid.feePaid,
            operationId: claimed.operationId,
          }),
      );

    /**
     * Quotes `amount` at the target unless `prepared` is given, and holds
     * that quote while `pay` works on it.
     */
    const holdingTargetQuote = <A, E>(
      draft: AutoswapDraft,
      target: LoadedWallet,
      amount: number,
      prepared: DecodedMintQuote | undefined,
      pay: (quote: DecodedMintQuote) => Effect.Effect<A, E>,
    ): Effect.Effect<A, E | MintUnreachable | MintRejected> =>
      Effect.gen(function* () {
        const quote =
          prepared ??
          (yield* createTargetQuote(target, draft.targetMint, amount));
        const held = { mint: draft.targetMint, quoteId: quote.quoteId };
        return yield* Effect.acquireUseRelease(
          // Held before the record lands, so no resume that reads it claims it too.
          Effect.sync(() => inFlight.hold(held)),
          () => pay(quote),
          () => inFlight.release(held),
        );
      });

    /** The source, the target, its bound keyset, and the source's spendable proofs. */
    const claimParties = (draft: AutoswapDraft) =>
      Effect.gen(function* () {
        const source = yield* instances.get(draft.sourceMint, sat);
        const target = yield* instances.get(draft.targetMint, sat);
        const keysetId = yield* boundKeysetId(draft.targetMint, target);
        const selectSource = selectSpendableProofs(
          {
            kv,
            proofStore,
            inspector,
            wallet: source,
            mint: draft.sourceMint,
            unit: sat,
            reason: "autoswap",
          },
          draft.sourceProofIds,
        );
        return { source, target, keysetId, selectSource };
      });

    /** A melt quote for `invoice` at the source; it only prices, never pays, holds, or counts. */
    const quoteSourceMelt = (draft: AutoswapDraft, invoice: Bolt11Invoice) =>
      melt.quote(new MeltDraft({ mint: draft.sourceMint, invoice })).pipe(
        Effect.catchTags({
          PaymentFailed: Effect.die,
          PaymentPending: Effect.die,
          QuoteExpired: Effect.die,
          CounterLockTimeout: Effect.die,
          MaxTotalExceeded: Effect.die,
        }),
      );

    // ---------------------------------------------------------------------
    // Default rules, for a draft without `maxFromSource` and an estimate not
    // asked to be exact. The input fee is `inputFeeAllowance` over the
    // source's proofs, and the melt prices itself.
    // ---------------------------------------------------------------------

    /** Records the claim on `quote`, pays it from the source, mints at the target. */
    const payAndClaim = (
      draft: AutoswapDraft,
      target: LoadedWallet,
      keysetId: PendingAutoswapClaim["keysetId"],
      amount: number,
      quote: DecodedMintQuote,
    ): Effect.Effect<
      Result.Result<AutoswapReceipt, InsufficientFunds>,
      AutoswapError
    > =>
      Effect.gen(function* () {
        const record = yield* recordClaim(draft, keysetId, amount, quote);
        const paid = yield* Effect.result(
          melt.melt(
            new MeltDraft({
              mint: draft.sourceMint,
              invoice: quote.invoice,
              sourceOperationId: draft.sourceOperationId,
              sourceProofIds: draft.sourceProofIds,
            }),
          ),
        );
        if (Result.isFailure(paid)) {
          if (paid.failure._tag !== "InsufficientFunds") {
            return yield* Effect.fail(asAutoswapError(paid.failure));
          }
          yield* records.settle(record, "failed");
          return Result.fail(paid.failure);
        }
        return Result.succeed(
          yield* claimPaid(draft, target, record, paid.success),
        );
      });

    /**
     * One sized attempt: quote at the target, record the claim, melt at the
     * source, mint at the target. `InsufficientFunds` (the left) is the only
     * outcome that may retire the record — the melt prices itself before it
     * touches a proof, so nothing was paid. Every other failure leaves the
     * record behind, because the invoice may have settled.
     */
    const swapAmount = (
      draft: AutoswapDraft,
      target: LoadedWallet,
      keysetId: PendingAutoswapClaim["keysetId"],
      amount: number,
      prepared?: DecodedMintQuote,
    ): Effect.Effect<
      Result.Result<AutoswapReceipt, InsufficientFunds>,
      AutoswapError
    > =>
      holdingTargetQuote(draft, target, amount, prepared, (quote) =>
        payAndClaim(draft, target, keysetId, amount, quote),
      );

    /** Move exactly `amount`: one attempt, no step-down. */
    const claimAmount = (
      draft: AutoswapDraft,
      target: LoadedWallet,
      keysetId: PendingAutoswapClaim["keysetId"],
      amount: Amount,
      quote: DecodedMintQuote,
      inputFee: number,
      available: number,
    ): Effect.Effect<AutoswapReceipt, AutoswapError> =>
      Effect.gen(function* () {
        if (amount + inputFee > available) {
          return yield* new InsufficientFunds({
            mint: draft.sourceMint,
            required: Amount.make(amount + inputFee),
            available: NonNegativeAmount.make(available),
          });
        }
        const outcome = yield* swapAmount(
          draft,
          target,
          keysetId,
          amount,
          quote,
        );
        return yield* Effect.fromResult(outcome);
      });

    /** Move the whole balance, stepping down until the fees fit. */
    const sweep = (
      draft: AutoswapDraft,
      target: LoadedWallet,
      keysetId: PendingAutoswapClaim["keysetId"],
      inputFee: number,
      available: number,
    ): Effect.Effect<AutoswapReceipt, AutoswapError> =>
      Effect.gen(function* () {
        let amount = available - inputFee;
        let shortfall: InsufficientFunds | null = null;
        for (let attempt = 0; attempt < MAX_AMOUNT_ATTEMPTS; attempt += 1) {
          if (amount <= 0) break;
          const outcome = yield* swapAmount(draft, target, keysetId, amount);
          if (Result.isSuccess(outcome)) return outcome.success;
          shortfall = outcome.failure;
          // The shortage prices this attempt's Lightning fee reserve
          // (`required - amount`); the next attempt gives that up along with
          // the input-fee margin. `amount - 1` only guards a mint reporting a
          // shortage the arithmetic cannot see, so the loop always shrinks.
          amount = Math.min(
            outcome.failure.available -
              (outcome.failure.required - amount) -
              inputFee,
            amount - 1,
          );
        }
        return yield* shortfall ??
          new InsufficientFunds({
            mint: draft.sourceMint,
            required: Amount.make(Math.max(inputFee, 1)),
            available: NonNegativeAmount.make(available),
          });
      });

    const claimByDefault = (
      draft: AutoswapDraft,
    ): Effect.Effect<AutoswapReceipt, AutoswapError> =>
      Effect.gen(function* () {
        const { source, target, keysetId, selectSource } =
          yield* claimParties(draft);
        // Upper bound on what the melt's own swap pays the source mint in
        // cashu input fees; the Lightning fee reserve is learned per attempt.
        const inputFeeOf = (selection: SpendSelection) =>
          inputFeeAllowance(source, selection.spendable.length);
        if (draft.amount === undefined) {
          const selection = yield* selectSource;
          return yield* sweep(
            draft,
            target,
            keysetId,
            inputFeeOf(selection),
            selection.available,
          );
        }
        const [selection, quote] = yield* Effect.all(
          [
            selectSource,
            createTargetQuote(target, draft.targetMint, draft.amount),
          ],
          { concurrency: 2 },
        );
        return yield* claimAmount(
          draft,
          target,
          keysetId,
          draft.amount,
          quote,
          inputFeeOf(selection),
          selection.available,
        );
      });

    /**
     * A mint quote at the target and a melt quote for its invoice at the
     * source, plus the input-fee allowance over the source's stored
     * `available` proofs.
     */
    const estimateByDefault = (
      draft: AutoswapDraft,
    ): Effect.Effect<AutoswapEstimate, AutoswapEstimateError> =>
      Effect.gen(function* () {
        const source = yield* instances.get(draft.sourceMint, sat);
        const target = yield* instances.get(draft.targetMint, sat);
        const candidates = availableProofsAt(
          yield* proofStore.loadUnspent,
          draft.sourceMint,
          sat,
          draft.sourceProofIds,
        );
        const available = totalAmount(candidates);
        const inputFee = inputFeeAllowance(source, candidates.length);
        const amount = draft.amount ?? available - inputFee;
        if (amount <= 0 || amount + inputFee > available) {
          return yield* new InsufficientFunds({
            mint: draft.sourceMint,
            required: Amount.make(Math.max(amount, 1) + inputFee),
            available: NonNegativeAmount.make(available),
          });
        }
        const targetQuote = yield* createTargetQuote(
          target,
          draft.targetMint,
          amount,
        );
        const meltQuote = yield* quoteSourceMelt(draft, targetQuote.invoice);
        return new AutoswapEstimate({
          sourceMint: draft.sourceMint,
          targetMint: draft.targetMint,
          amount: Amount.make(amount),
          lightningFeeReserve: meltQuote.feeReserve,
          inputFee: NonNegativeAmount.make(inputFee),
          totalFromSource: Amount.make(
            amount + meltQuote.feeReserve + inputFee,
          ),
        });
      });

    // ---------------------------------------------------------------------
    // Exact rules, for a draft with `maxFromSource` and an estimate asked to
    // be exact. Every input fee the move can pay is counted (`sourceCost`),
    // and the melt pays the quote checked against the limit, held to it.
    // ---------------------------------------------------------------------

    /** The stored `available` proofs at `mint` a melt can spend, without a NUT-07 check. */
    const storedWorthSpending = (wallet: LoadedWallet, draft: AutoswapDraft) =>
      Effect.map(proofStore.loadUnspent, (proofs) =>
        proofsWorthSpending(
          wallet,
          availableProofsAt(
            proofs,
            draft.sourceMint,
            sat,
            draft.sourceProofIds,
          ).map(toDomainProof),
        ),
      );

    /**
     * The most paying `quote` can take from the source: the melt inputs,
     * minted fee-inclusive, plus the funding swap's fee over every proof its
     * selection can pick for them.
     */
    const sourceCost = (
      draft: AutoswapDraft,
      quote: MeltQuote,
    ): Effect.Effect<number, MintUnreachable | MintRejected> =>
      Effect.gen(function* () {
        const source = yield* instances.get(quote.mint, sat);
        const worthy = yield* storedWorthSpending(source, draft);
        const inputs = feeInclusiveTotal(
          source,
          quote.amount + quote.feeReserve,
        );
        return inputs + selectionInputFee(source, worthy, inputs);
      });

    /**
     * The source's melt quote for `quote`'s invoice, when the most paying it
     * can take (`sourceCost`, as `estimate` prices `totalFromSource`) stays
     * within `maxFromSource`. `required` leaves out the claim's input fee,
     * as the melt's own shortage does, so a sweep steps down by the same
     * rule.
     */
    const meltQuoteWithin = (
      draft: AutoswapDraft,
      quote: DecodedMintQuote,
      inputFee: number,
      maxFromSource: number,
    ): Effect.Effect<
      Result.Result<QuoteId, InsufficientFunds>,
      AutoswapError
    > =>
      Effect.gen(function* () {
        const meltQuote = yield* melt
          .quote(
            new MeltDraft({
              mint: draft.sourceMint,
              invoice: quote.invoice,
              sourceProofIds: draft.sourceProofIds,
            }),
          )
          .pipe(Effect.mapError(asAutoswapError));
        const maxTotal = yield* sourceCost(draft, meltQuote);
        return maxTotal > maxFromSource
          ? Result.fail(
              new InsufficientFunds({
                mint: draft.sourceMint,
                required: Amount.make(Math.max(maxTotal - inputFee, 1)),
                available: NonNegativeAmount.make(maxFromSource),
              }),
            )
          : Result.succeed(meltQuote.quoteId);
      });

    /**
     * Checks the price against `maxFromSource`, records the claim on `quote`,
     * pays the checked melt quote held to that limit, mints at the target.
     */
    const payAndClaimWithin = (
      draft: AutoswapDraft,
      target: LoadedWallet,
      keysetId: PendingAutoswapClaim["keysetId"],
      amount: number,
      inputFee: number,
      maxFromSource: number,
      quote: DecodedMintQuote,
    ): Effect.Effect<
      Result.Result<AutoswapReceipt, InsufficientFunds>,
      AutoswapError
    > =>
      Effect.gen(function* () {
        const within = yield* meltQuoteWithin(
          draft,
          quote,
          inputFee,
          maxFromSource,
        );
        if (Result.isFailure(within)) return Result.fail(within.failure);
        const record = yield* recordClaim(draft, keysetId, amount, quote);
        const paid = yield* Effect.result(
          melt.melt(
            new MeltDraft({
              mint: draft.sourceMint,
              invoice: quote.invoice,
              quoteId: within.success,
              maxTotal: Amount.make(maxFromSource),
              sourceOperationId: draft.sourceOperationId,
              sourceProofIds: draft.sourceProofIds,
            }),
          ),
        );
        if (Result.isFailure(paid)) {
          const { failure } = paid;
          if (
            failure._tag !== "InsufficientFunds" &&
            failure._tag !== "MaxTotalExceeded"
          ) {
            return yield* Effect.fail(asAutoswapError(failure));
          }
          yield* records.settle(record, "failed");
          return failure._tag === "InsufficientFunds"
            ? Result.fail(failure)
            : yield* failure;
        }
        return Result.succeed(
          yield* claimPaid(draft, target, record, paid.success),
        );
      });

    /**
     * One sized attempt within `maxFromSource`. `InsufficientFunds` (the
     * left) and `MaxTotalExceeded` are the only outcomes that may retire the
     * record — the melt refuses both while funding its inputs, before it
     * writes its own record or sends the melt request, so nothing was paid.
     * Every other failure leaves the record behind, because the invoice may
     * have settled.
     */
    const swapAmountWithin = (
      draft: AutoswapDraft,
      target: LoadedWallet,
      keysetId: PendingAutoswapClaim["keysetId"],
      amount: number,
      inputFee: number,
      maxFromSource: number,
      prepared?: DecodedMintQuote,
    ): Effect.Effect<
      Result.Result<AutoswapReceipt, InsufficientFunds>,
      AutoswapError
    > =>
      holdingTargetQuote(draft, target, amount, prepared, (quote) =>
        payAndClaimWithin(
          draft,
          target,
          keysetId,
          amount,
          inputFee,
          maxFromSource,
          quote,
        ),
      );

    /** Move exactly `amount` within `maxFromSource`: one attempt, no step-down. */
    const claimAmountWithin = (
      draft: AutoswapDraft,
      target: LoadedWallet,
      keysetId: PendingAutoswapClaim["keysetId"],
      amount: Amount,
      quote: DecodedMintQuote,
      inputFee: number,
      available: number,
      maxFromSource: number,
    ): Effect.Effect<AutoswapReceipt, AutoswapError> =>
      Effect.gen(function* () {
        if (amount + inputFee > available) {
          return yield* new InsufficientFunds({
            mint: draft.sourceMint,
            required: Amount.make(amount + inputFee),
            available: NonNegativeAmount.make(available),
          });
        }
        const outcome = yield* swapAmountWithin(
          draft,
          target,
          keysetId,
          amount,
          inputFee,
          maxFromSource,
          quote,
        );
        return yield* Effect.fromResult(outcome);
      });

    /** Move `budget`, the balance up to `maxFromSource`, stepping down until the fees fit. */
    const sweepWithin = (
      draft: AutoswapDraft,
      target: LoadedWallet,
      keysetId: PendingAutoswapClaim["keysetId"],
      inputFee: number,
      budget: number,
      maxFromSource: number,
    ): Effect.Effect<AutoswapReceipt, AutoswapError> =>
      Effect.gen(function* () {
        let amount = budget - inputFee;
        let shortfall: InsufficientFunds | null = null;
        for (let attempt = 0; attempt < MAX_AMOUNT_ATTEMPTS; attempt += 1) {
          if (amount <= 0) break;
          const outcome = yield* swapAmountWithin(
            draft,
            target,
            keysetId,
            amount,
            inputFee,
            maxFromSource,
          );
          if (Result.isSuccess(outcome)) return outcome.success;
          shortfall = outcome.failure;
          // As in `sweep`: give up this attempt's Lightning fee reserve and
          // the input-fee margin, and always shrink.
          amount = Math.min(
            outcome.failure.available -
              (outcome.failure.required - amount) -
              inputFee,
            amount - 1,
          );
        }
        return yield* shortfall ??
          new InsufficientFunds({
            mint: draft.sourceMint,
            required: Amount.make(Math.max(inputFee, 1)),
            available: NonNegativeAmount.make(budget),
          });
      });

    const claimWithin = (
      draft: AutoswapDraft,
      maxFromSource: number,
    ): Effect.Effect<AutoswapReceipt, AutoswapError> =>
      Effect.gen(function* () {
        const { source, target, keysetId, selectSource } =
          yield* claimParties(draft);
        // The funding swap's input fee, counted as the exact estimate counts
        // it; the Lightning fee reserve is learned per attempt.
        const inputFeeOf = (selection: SpendSelection, amount: number) =>
          selectionInputFee(
            source,
            selection.spendable.map(toDomainProof),
            amount,
          );
        if (draft.amount === undefined) {
          const selection = yield* selectSource;
          const budget = Math.min(selection.available, maxFromSource);
          return yield* sweepWithin(
            draft,
            target,
            keysetId,
            inputFeeOf(selection, budget),
            budget,
            maxFromSource,
          );
        }
        const [selection, quote] = yield* Effect.all(
          [
            selectSource,
            createTargetQuote(target, draft.targetMint, draft.amount),
          ],
          { concurrency: 2 },
        );
        return yield* claimAmountWithin(
          draft,
          target,
          keysetId,
          draft.amount,
          quote,
          inputFeeOf(selection, draft.amount),
          selection.available,
          maxFromSource,
        );
      });

    /** Quotes `amount` at the target and prices paying its invoice from the source. */
    const priceMove = (
      draft: AutoswapDraft,
      target: LoadedWallet,
      amount: number,
    ): Effect.Effect<AutoswapEstimate, AutoswapEstimateError> =>
      Effect.gen(function* () {
        const targetQuote = yield* createTargetQuote(
          target,
          draft.targetMint,
          amount,
        );
        const meltQuote = yield* quoteSourceMelt(draft, targetQuote.invoice);
        const maxTotal = yield* sourceCost(draft, meltQuote);
        return new AutoswapEstimate({
          sourceMint: draft.sourceMint,
          targetMint: draft.targetMint,
          amount: Amount.make(amount),
          lightningFeeReserve: meltQuote.feeReserve,
          inputFee: NonNegativeAmount.make(
            maxTotal - meltQuote.amount - meltQuote.feeReserve,
          ),
          totalFromSource: Amount.make(maxTotal),
        });
      });

    /**
     * A bounded search for an amount whose total fits `spendable`. Nothing
     * above `spendable` fits, since the total is at least the amount.
     * Stepping down by each overshoot reaches a fitting amount (at most
     * `MAX_AMOUNT_ATTEMPTS` pricings); bisecting between it and the smallest
     * amount priced over takes `ceil(log2(that overshoot))` more. The result
     * is the largest fitting amount when the total grows with the amount; a
     * split into more proofs can make a smaller amount cost more, and the
     * bisection may then return a smaller amount that fits.
     */
    const priceSweep = (
      draft: AutoswapDraft,
      target: LoadedWallet,
      spendable: number,
    ): Effect.Effect<AutoswapEstimate, AutoswapEstimateError> =>
      Effect.gen(function* () {
        const fits = (priced: AutoswapEstimate) =>
          priced.totalFromSource <= spendable;
        let over = yield* priceMove(draft, target, spendable);
        if (fits(over)) return over;
        let fit: AutoswapEstimate;
        for (let attempt = 1; ; attempt += 1) {
          const amount = over.amount - (over.totalFromSource - spendable);
          if (amount <= 0 || attempt >= MAX_AMOUNT_ATTEMPTS) {
            return yield* new InsufficientFunds({
              mint: draft.sourceMint,
              required: over.totalFromSource,
              available: NonNegativeAmount.make(spendable),
            });
          }
          const priced: AutoswapEstimate = yield* priceMove(
            draft,
            target,
            amount,
          );
          if (fits(priced)) {
            fit = priced;
            break;
          }
          over = priced;
        }
        while (over.amount - fit.amount > 1) {
          const priced: AutoswapEstimate = yield* priceMove(
            draft,
            target,
            Math.floor((fit.amount + over.amount) / 2),
          );
          if (fits(priced)) fit = priced;
          else over = priced;
        }
        return fit;
      });

    /** Prices over the stored proofs worth spending, with every input fee the move can pay. */
    const estimateExactly = (
      draft: AutoswapDraft,
    ): Effect.Effect<AutoswapEstimate, AutoswapEstimateError> =>
      Effect.gen(function* () {
        const source = yield* instances.get(draft.sourceMint, sat);
        const target = yield* instances.get(draft.targetMint, sat);
        const spendable = totalAmount(
          yield* storedWorthSpending(source, draft),
        );
        const amount = draft.amount ?? spendable;
        if (amount <= 0 || amount > spendable) {
          return yield* new InsufficientFunds({
            mint: draft.sourceMint,
            required: Amount.make(Math.max(amount, 1)),
            available: NonNegativeAmount.make(spendable),
          });
        }
        return draft.amount === undefined
          ? yield* priceSweep(draft, target, spendable)
          : yield* priceMove(draft, target, amount);
      });

    // ---------------------------------------------------------------------

    /** A draft carrying `maxFromSource` opts into the exact rules. */
    const claim = (
      draft: AutoswapDraft,
    ): Effect.Effect<AutoswapReceipt, AutoswapError> =>
      (draft.maxFromSource === undefined
        ? claimByDefault(draft)
        : claimWithin(draft, draft.maxFromSource)
      ).pipe(
        inspectOperationWith(
          inspector,
          "autoswap.claim",
          {
            sourceMint: draft.sourceMint,
            targetMint: draft.targetMint,
            amount: draft.amount ?? null,
          },
          (receipt) => receipt,
        ),
      );

    /**
     * Prices a move without paying anything: mint quotes at the target and
     * melt quotes for their invoices at the source, all left to expire. Reads
     * the stored `available` proofs without a NUT-07 check, so no proof
     * changes state.
     */
    const estimate = (
      draft: AutoswapDraft,
      options?: AutoswapEstimateOptions,
    ): Effect.Effect<AutoswapEstimate, AutoswapEstimateError> =>
      (options?.exact === true
        ? estimateExactly(draft)
        : estimateByDefault(draft)
      ).pipe(
        inspectOperationWith(
          inspector,
          "autoswap.estimate",
          {
            sourceMint: draft.sourceMint,
            targetMint: draft.targetMint,
            amount: draft.amount ?? null,
          },
          (estimated) => estimated,
        ),
      );

    const resultOf = (
      pending: PendingAutoswapClaim,
      status: "claimed" | "not-claimable-yet" | "dropped",
      claimed: ClaimedQuote | null,
    ): AutoswapClaimResult =>
      new AutoswapClaimResult({
        quoteId: pending.quoteId,
        targetMint: pending.mint,
        status,
        operationId: pending.id,
        amount: claimed?.amount ?? null,
      });

    const dropClaim = (
      pending: PendingAutoswapClaim,
    ): Effect.Effect<AutoswapClaimResult> =>
      Effect.as(
        records.settle(pending, "failed"),
        resultOf(pending, "dropped", null),
      );

    /**
     * A record the mint's own answer says is not progressing — a confirmed
     * UNPAID, or a rejected claim: kept until its deadline (the melt may
     * still be settling, the rejection may be a transient 4xx) and retired
     * after a day of the mint answering the same way.
     */
    const expireOrKeep = (
      pending: PendingAutoswapClaim,
    ): Effect.Effect<AutoswapClaimResult> =>
      Effect.flatMap(nowSeconds, (now) =>
        now > records.deadlineOf(pending)
          ? dropClaim(pending)
          : Effect.succeed(resultOf(pending, "not-claimable-yet", null)),
      );

    /**
     * One persisted claim. Only the mint's own answer, held past the
     * deadline, may retire it: a confirmed UNPAID (the melt never happened)
     * or a rejected claim (its deterministic recovery is exhausted). A mint
     * that will not load or answer says nothing about funds possibly
     * waiting at the target, so the record is kept — a local clock alone
     * must never prune a quote that was paid right before a crash.
     */
    const resumeOne = (
      pending: PendingAutoswapClaim,
    ): Effect.Effect<AutoswapClaimResult> =>
      Effect.gen(function* () {
        const wallet = yield* instances.get(pending.mint, pending.unit);
        const state = (yield* checkMintQuote(wallet, pending)).state;
        emitQuoteState(inspector, "autoswap", pending, state);
        if (state === QUOTE_UNPAID) return yield* expireOrKeep(pending);
        return yield* claimMintQuote(claimContext(wallet), pending).pipe(
          Effect.map((claimed) => resultOf(pending, "claimed", claimed)),
          Effect.catch((error) =>
            error._tag === "MintRejected"
              ? // An issued quote is money: only its proofs close the claim.
                Effect.flatMap(checkMintQuote(wallet, pending), (quote) =>
                  quote.state === QUOTE_PAID
                    ? expireOrKeep(pending)
                    : Effect.succeed(
                        resultOf(pending, "not-claimable-yet", null),
                      ),
                )
              : Effect.succeed(resultOf(pending, "not-claimable-yet", null)),
          ),
        );
      }).pipe(
        Effect.catch(() =>
          Effect.succeed(resultOf(pending, "not-claimable-yet", null)),
        ),
      );

    /**
     * Held only while it is worked on, so a later pass can recheck a claim
     * this pass is done with. Read again once held: a fiber that settled it
     * meanwhile released it only after that write.
     */
    const resumeUnlessInFlight = (
      listed: PendingAutoswapClaim,
    ): Effect.Effect<ReadonlyArray<AutoswapClaimResult>> =>
      inFlight.holding(
        listed,
        Effect.flatMap(records.read(listed.mint, listed.quoteId), (pending) =>
          pending === null
            ? Effect.succeed([])
            : Effect.map(resumeOne(pending), (result) => [result]),
        ),
        Effect.succeed([]),
      );

    /** Claims another fiber is working on are left to it. */
    const resumePendingClaims: Effect.Effect<
      ReadonlyArray<AutoswapClaimResult>
    > = Effect.flatMap(records.readAll, (listed) =>
      Effect.map(Effect.forEach(listed, resumeUnlessInFlight), (results) =>
        results.flat(),
      ),
    ).pipe(
      inspectOperationWith(
        inspector,
        "autoswap.resumePendingClaims",
        {},
        (results) => results,
      ),
    );

    return { claim, estimate, resumePendingClaims } as const;
  }),
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide([WalletInstances.layer, Melt.layer]),
  );
}
