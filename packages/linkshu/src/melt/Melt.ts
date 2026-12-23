import type {
  MeltProofsResponse,
  MeltQuoteBolt11Response,
  SendResponse,
} from "@cashu/cashu-ts";
import {
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Result,
  Schema,
  Struct,
} from "effect";
import {
  EnvelopeNotFound,
  InsufficientFunds,
  MintRejected,
  MintUnreachable,
  MaxTotalExceeded,
  PaymentFailed,
  PaymentPending,
  QuoteExpired,
} from "../domain/errors";
import type { CounterLockTimeout } from "../domain/errors";
import {
  Amount,
  NonNegativeAmount,
  PaymentPreimage,
  UnixSeconds,
} from "../domain/primitives";
import type {
  Bolt11Invoice,
  MintUrl,
  OperationId,
  QuoteId,
  TokenText,
} from "../domain/primitives";
import type { EnvelopeMeltDraft, EnvelopeMeltError } from "../envelope/domain";
import { firstEnvelopeSecret } from "../envelope/internal/derivation";
import {
  closeIfSpent,
  envelopeOfMelt,
  heldRowsOf,
  loadEnvelope,
  returnToEnvelope,
  storedRowsOf,
  withEnvelopeLease,
} from "../envelope/internal/envelopes";
import type { MeltOfEnvelope } from "../envelope/internal/envelopes";
import { Inspector } from "../inspector/Inspector";
import { cashuAmountToNumber } from "../internal/cashuAmounts";
import { recoverFromCollision } from "../internal/collisionRecovery";
import { errorMessage } from "../internal/errorMessage";
import {
  advanceCounterTo,
  nextCounter,
  withCounterLock,
} from "../internal/counters";
import type { CounterScope } from "../internal/counters";
import type { KeyLeaseOptions } from "../internal/lease";
import { LeaseLockTimeout, withKeyLease } from "../internal/lease";
import { inspectOperation, inspectOperationWith } from "../internal/operations";
import { isRecoverableOutputCollision } from "../internal/outputCollisions";
import {
  domainToNewProofs,
  bookProofs,
  proofsAt,
  setProofState,
  knownSecretsOf,
  toDomainProof,
  toNewProofs,
  totalAmount,
} from "../internal/proofs";
import { checkProofStates, unspentProofs } from "../internal/proofStates";
import { pollUntil } from "../internal/poll";
import { decodeQuoteId, emitQuoteState } from "../internal/quotes";
import {
  malformedSwapProofs,
  selectSpendableProofs,
  settleSwap,
  swapProofsForAmount,
} from "../internal/spend";
import type { SpendContext, SpendSelection } from "../internal/spend";
import { nowSeconds } from "../internal/time";
import { sat } from "../internal/units";
import {
  feeInclusiveTotal,
  inputFeeForProofs,
} from "../mint/internal/keysetFees";
import {
  boundKeysetId,
  classifyMintError,
  WalletInstances,
} from "../mint/internal/WalletInstances";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import { CashuSeed } from "../ports/CashuSeed";
import { KeyValueStore } from "../ports/KeyValueStore";
import { OperationStore } from "../ports/OperationStore";
import { ProofStore } from "../ports/ProofStore";
import type { StoredOperation } from "../ports/OperationStore";
import type { StoredProof } from "../ports/ProofStore";
import type { Proof } from "../token/domain";
import { toDomainProofs } from "../token/internal/cashuProofs";
import { MeltCost, MeltQuote, MeltReceipt, MeltResumeResult } from "./domain";
import type { MeltDraft, MeltError } from "./domain";
import { blankOutputCount } from "./internal/blankOutputs";
import { meltRecords } from "./internal/meltRecords";
import type { PendingMelt } from "./internal/meltRecords";

const MAX_MELT_ATTEMPTS = 5;
/**
 * Blind advance past a collision the NUT-09 probe cannot locate: orphaned
 * *unsigned* blanks at the mint (NUT 11004) never restore, so the jump must
 * clear a whole run of them, not just this melt's own blank range.
 */
const MELT_COLLISION_FALLBACK_BUMP = 64;
/** Bounded wait for a PENDING Lightning payment before handing off to resume. */
const PENDING_POLL_ATTEMPTS = 6;
const PENDING_POLL_INTERVAL = Duration.millis(500);
/** One unresponsive mint must not hold up the melts after it in a resume pass. */
const MINT_READ_TIMEOUT = Duration.seconds(30);
/**
 * The mint answers UNPAID until the melt request reaches it, and the record
 * syncs to other devices before that, so a resume releases the inputs on
 * UNPAID only once the record is older than this.
 */
const UNPAID_GRACE_SECONDS = 120;
const MELT_LOCK_KEY_PREFIX = "linkshu.meltLock.";

const decodeAmount = Schema.decodeUnknownOption(Amount);
const decodeReserve = Schema.decodeUnknownOption(NonNegativeAmount);
const decodeExpiry = Schema.decodeUnknownOption(UnixSeconds);
const decodePreimage = Schema.decodeUnknownOption(PaymentPreimage);
const decodeQuoteState = Schema.decodeUnknownOption(
  Schema.Literals(["UNPAID", "PENDING", "PAID"]),
);

type QuoteState = "UNPAID" | "PENDING" | "PAID" | null;

/** Serialized onto a melt record the mint rejected. */
const encodeMeltError = Schema.encodeSync(
  Schema.fromJsonString(Schema.Union([MintRejected, MintUnreachable])),
);

const toMeltQuote = (
  mint: MintUrl,
  raw: MeltQuoteBolt11Response,
): Effect.Effect<MeltQuote, MintRejected> => {
  const quoteId = decodeQuoteId(raw.quote);
  const amount = decodeAmount(cashuAmountToNumber(raw.amount));
  const feeReserve = decodeReserve(cashuAmountToNumber(raw.fee_reserve));
  if (
    quoteId._tag === "None" ||
    amount._tag === "None" ||
    feeReserve._tag === "None"
  ) {
    return Effect.fail(
      new MintRejected({
        mint,
        code: null,
        detail: "mint returned a malformed melt quote",
      }),
    );
  }
  const expiry = decodeExpiry(raw.expiry);
  return Effect.succeed(
    new MeltQuote({
      quoteId: quoteId.value,
      mint,
      amount: amount.value,
      feeReserve: feeReserve.value,
      expiresAt: expiry._tag === "Some" ? expiry.value : null,
    }),
  );
};

/** Runtime-validated quote state; anything unrecognized reads as unknown. */
const quoteStateOf = (raw: MeltQuoteBolt11Response): QuoteState => {
  const decoded = decodeQuoteState(
    typeof raw.state === "string" ? raw.state.trim().toUpperCase() : raw.state,
  );
  return decoded._tag === "Some" ? decoded.value : null;
};

const withoutPreimage = (receipt: MeltReceipt) =>
  Struct.omit(receipt, ["preimage"]);

const redactResumeResult = (result: MeltResumeResult | null) =>
  result && {
    ...result,
    receipt: result.receipt && withoutPreimage(result.receipt),
  };

/** Held while this context pays or resumes the quote, so no other does it at once. */
const meltLockKey = (quote: {
  readonly mint: MintUrl;
  readonly quoteId: QuoteId;
}): string =>
  MELT_LOCK_KEY_PREFIX +
  [quote.mint, quote.quoteId].map(encodeURIComponent).join(".");

const counterScopeOf = (pending: PendingMelt): CounterScope => ({
  mint: pending.mint,
  unit: pending.unit,
  keysetId: pending.keysetId,
});

/** Another device can sync a pending record before the attempt naming its blank slot. */
const changeSlotKnown = (pending: PendingMelt): boolean =>
  pending.counter !== null ||
  blankOutputCount(pending.inputsTotal - pending.amount) === 0;

/** Bounds a read-only mint call, so interrupting it never cuts a local write short. */
const boundedRead =
  (mint: MintUrl) =>
  <A, E, R>(
    read: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E | MintUnreachable, R> =>
    Effect.timeoutOrElse(read, {
      duration: MINT_READ_TIMEOUT,
      orElse: () =>
        Effect.fail(
          new MintUnreachable({
            mint,
            detail: "the mint did not answer in time",
          }),
        ),
    });

const paymentPendingOf = (pending: PendingMelt): PaymentPending =>
  new PaymentPending({
    mint: pending.mint,
    quoteId: pending.quoteId,
    operationId: pending.id,
    amount: pending.amount,
  });

/** Everything the post-swap melt steps need to settle one payment. */
interface MeltExecution {
  readonly wallet: LoadedWallet;
  readonly raw: MeltQuoteBolt11Response;
  readonly inputs: ReadonlyArray<Proof>;
  readonly pending: PendingMelt;
}

interface MeltChange {
  readonly proofs: ReadonlyArray<Proof>;
  readonly amount: number;
}

/** Fresh melt inputs swapped out of the balance, not yet booked. */
interface FundedInputs {
  readonly swapFee: NonNegativeAmount;
  readonly spendContext: SpendContext;
  readonly spendable: ReadonlyArray<StoredProof>;
  readonly swapped: SendResponse;
  readonly inputs: ReadonlyArray<Proof>;
}

/** What `melt` and `meltEnvelope` pay: an invoice at a mint, maybe already quoted. */
interface MeltTarget {
  readonly mint: MintUrl;
  readonly invoice: Bolt11Invoice;
  readonly quoteId?: QuoteId | undefined;
  /** The amount an amountless invoice is paid with. */
  readonly amount?: Amount | undefined;
}

/**
 * Paying a bolt11 invoice from the wallet: quote, swap `amount + feeReserve`
 * out (fee-inclusive), melt, and account NUT-08 blank outputs by advancing
 * the deterministic counter past the full blank range — not just the change
 * actually returned — so orphaned blind signatures at the mint can never
 * collide with later derivations. Change and any post-swap remainder are
 * persisted as `available` proofs before the receipt resolves; a failure
 * after the swap loses no funds. A melt the mint has not settled leaves a
 * `melt` operation `held` over its inputs, and `resumePending` finishes it.
 * An envelope's proofs that a melt did not spend go back to the envelope.
 */
export class Melt extends Context.Service<Melt>()("linkshu/Melt", {
  make: Effect.gen(function* () {
    const kv = yield* KeyValueStore;
    const proofStore = yield* ProofStore;
    const operationStore = yield* OperationStore;
    const instances = yield* WalletInstances;
    const inspector = yield* Inspector.orNoop;
    const { bip39Seed } = yield* CashuSeed;
    const ctx = { kv, proofStore, operationStore, inspector };
    const records = meltRecords({ kv, operationStore, inspector });

    const createQuoteAt = (
      wallet: LoadedWallet,
      draft: MeltTarget,
    ): Effect.Effect<
      { raw: MeltQuoteBolt11Response; quote: MeltQuote },
      MintUnreachable | MintRejected
    > =>
      Effect.gen(function* () {
        const raw = yield* Effect.tryPromise({
          try: () =>
            draft.amount === undefined
              ? wallet.createMeltQuoteBolt11(draft.invoice)
              : wallet.createMeltQuoteBolt11(
                  draft.invoice,
                  draft.amount * 1000,
                ),
          catch: (error) => classifyMintError(draft.mint, error),
        });
        const quote = yield* toMeltQuote(draft.mint, raw);
        if (draft.amount !== undefined && quote.amount !== draft.amount)
          return yield* new MintRejected({
            mint: draft.mint,
            code: null,
            detail: "melt quote does not match the requested amount",
          });
        emitQuoteState(inspector, "melt", quote, raw.state);
        return { raw, quote };
      });

    const checkQuote = (
      wallet: LoadedWallet,
      quote: { readonly quoteId: QuoteId; readonly mint: MintUrl },
    ): Effect.Effect<MeltQuoteBolt11Response, MintUnreachable | MintRejected> =>
      Effect.tryPromise({
        try: () => wallet.checkMeltQuoteBolt11(quote.quoteId),
        catch: (error) => classifyMintError(quote.mint, error),
      });

    const heldInputs = (
      pending: PendingMelt,
    ): Effect.Effect<ReadonlyArray<StoredProof>> =>
      Effect.map(proofStore.findByOperation(pending.id), (proofs) =>
        proofs.filter((proof) => proof.state === "held"),
      );

    /** Inputs of a melt the mint did not execute: back to their envelope or the balance. */
    const returnInputs = (
      melt: MeltOfEnvelope,
      inputs: ReadonlyArray<StoredProof>,
      reason: string,
    ): Effect.Effect<void, MintRejected> =>
      Effect.gen(function* () {
        const rest = yield* returnToEnvelope(ctx, melt, inputs, reason);
        yield* setProofState(ctx, rest, "available", reason, null);
      });

    /**
     * The mint never executed (or reversed) the melt: the inputs return to
     * their envelope or the balance, and the record is closed.
     */
    const releaseInputs = (
      pending: PendingMelt,
      status: "unpaid" | "failed",
      reason: string,
      error?: string,
    ): Effect.Effect<void, MintRejected> =>
      Effect.gen(function* () {
        yield* returnInputs(pending, yield* heldInputs(pending), reason);
        yield* records.settle(pending, status, { error: error ?? null });
      });

    /** Inputs of a closed melt follow its outcome: spent when it paid, else returned. */
    const settleClosedInputs = (
      melt: StoredOperation,
      inputs: ReadonlyArray<StoredProof>,
    ): Effect.Effect<void, MintRejected> =>
      melt.status === "paid"
        ? setProofState(ctx, inputs, "spent", "melt-late-input")
        : returnInputs(
            { mint: melt.mint, envelope: melt.tokenText },
            inputs,
            "melt-late-input",
          );

    /**
     * Proofs still `held` under a closed melt: they synced in after the
     * melt settled, here or on another device.
     */
    const lateInputs = Effect.gen(function* () {
      const closed = new Map(
        (yield* operationStore.loadAll)
          .filter(
            (operation) =>
              operation.kind === "melt" && operation.status !== "pending",
          )
          .map((operation) => [operation.id, operation]),
      );
      const late = new Map<StoredOperation, StoredProof[]>();
      for (const proof of yield* proofStore.loadUnspent) {
        const melt =
          proof.state === "held" && proof.operationId !== null
            ? closed.get(proof.operationId)
            : undefined;
        if (melt !== undefined)
          late.set(melt, [...(late.get(melt) ?? []), proof]);
      }
      return late;
    });

    /**
     * Re-derives the melt's blank range via NUT-09 when the change proofs did
     * not arrive with the response (deferred change, lost response, resume).
     * All signed change reduces the fee, even if another device already
     * collected it. Only missing, unspent proofs can enter the balance.
     */
    const reclaimBlankChange = (
      wallet: LoadedWallet,
      pending: PendingMelt,
    ): Effect.Effect<MeltChange, MintUnreachable | MintRejected> =>
      Effect.gen(function* () {
        const blanks = blankOutputCount(pending.inputsTotal - pending.amount);
        const blankStart = pending.counter;
        if (blankStart === null || blanks === 0)
          return { proofs: [], amount: 0 };
        const restored = yield* Effect.tryPromise({
          try: () =>
            wallet.restore(blankStart, blanks, { keysetId: pending.keysetId }),
          catch: (error) => classifyMintError(pending.mint, error),
        });
        const proofs = toDomainProofs(restored.proofs);
        if (proofs === null) {
          return yield* new MintRejected({
            mint: pending.mint,
            code: null,
            detail: "mint returned malformed proofs from the change reclaim",
          });
        }
        const known = yield* knownSecretsOf(proofStore, proofs);
        const unstored = proofs.filter((proof) => !known.has(proof.secret));
        const states = yield* checkProofStates(wallet, pending.mint, unstored);
        return {
          proofs: unspentProofs(unstored, states),
          amount: totalAmount(proofs),
        };
      });

    /**
     * The payment settled: NUT-08 change becomes `available` in the same
     * write that marks the held inputs `spent`, then the record closes, so
     * the funds are never outside the store; the actual fee is what the inputs lost beyond
     * invoice + change.
     */
    const finishPaid = (
      pending: PendingMelt,
      { proofs: change, amount: changeAmount }: MeltChange,
      paidQuote: MeltQuoteBolt11Response,
    ): Effect.Effect<MeltReceipt, MintRejected> =>
      Effect.gen(function* () {
        const feePaid = pending.inputsTotal - pending.amount - changeAmount;
        if (feePaid < 0) {
          return yield* new MintRejected({
            mint: pending.mint,
            code: null,
            detail: "mint returned more change than the melt inputs held",
          });
        }
        const inputs = yield* heldInputs(pending);
        // A concurrent restore may already have imported these change proofs.
        const known = yield* knownSecretsOf(proofStore, change);
        const freshChange = change.filter((proof) => !known.has(proof.secret));
        yield* bookProofs(
          ctx,
          [
            {
              proofs: domainToNewProofs(
                freshChange,
                pending.mint,
                pending.unit,
                "available",
                null,
                pending.sourceOperationId ?? inputs[0]?.sourceOperationId,
              ),
              reason: "melt-change",
            },
          ],
          [{ proofs: inputs, state: "spent", reason: "melt-paid" }],
        );
        const envelope = yield* envelopeOfMelt(ctx, pending, inputs);
        if (envelope !== null) {
          yield* closeIfSpent(ctx, envelope, "melt-paid");
        }
        const paid = NonNegativeAmount.make(feePaid);
        yield* records.settle(pending, "paid", { feePaid: paid });
        return new MeltReceipt({
          mint: pending.mint,
          quoteId: pending.quoteId,
          paidAmount: pending.amount,
          feeReserve: pending.feeReserve,
          feePaid: paid,
          swapFee: pending.swapFee ?? NonNegativeAmount.make(0),
          changeAmount: NonNegativeAmount.make(changeAmount),
          preimage: Option.getOrNull(
            decodePreimage(paidQuote.payment_preimage),
          ),
        });
      });

    /**
     * The one decision every post-request path shares: PAID finishes the
     * melt (change via NUT-09), UNPAID hands the inputs back, and anything
     * else leaves the inputs `held` under the record for `resumePending`.
     */
    const settleQuoteState = (
      wallet: LoadedWallet,
      pending: PendingMelt,
      answer: MeltQuoteBolt11Response | null,
    ): Effect.Effect<MeltReceipt, MeltError> =>
      Effect.gen(function* () {
        const state = answer && quoteStateOf(answer);
        if (state === "PAID" && !changeSlotKnown(pending)) {
          return yield* Effect.fail(paymentPendingOf(pending));
        }
        if (answer !== null && state === "PAID") {
          const change = yield* reclaimBlankChange(wallet, pending);
          return yield* finishPaid(pending, change, answer);
        }
        if (state === "UNPAID") {
          yield* releaseInputs(pending, "unpaid", "melt-unpaid");
          return yield* new PaymentFailed({
            mint: pending.mint,
            quoteId: pending.quoteId,
            detail: "the lightning payment failed at the mint",
          });
        }
        return yield* Effect.fail(paymentPendingOf(pending));
      });

    /**
     * A quote check with no melt answer behind it: the mint answers UNPAID
     * until the melt request reaches it, so a young UNPAID keeps the inputs held.
     */
    const settleCheckedState = (
      wallet: LoadedWallet,
      pending: PendingMelt,
      answer: MeltQuoteBolt11Response | null,
    ): Effect.Effect<MeltReceipt, MeltError> =>
      Effect.gen(function* () {
        const young =
          (yield* nowSeconds) - pending.createdAt < UNPAID_GRACE_SECONDS;
        if (answer && quoteStateOf(answer) === "UNPAID" && young) {
          return yield* Effect.fail(paymentPendingOf(pending));
        }
        return yield* settleQuoteState(wallet, pending, answer);
      });

    /** Bounded wait on a PENDING payment; the record outlives the wait. */
    const awaitPendingSettlement = (
      exec: MeltExecution,
    ): Effect.Effect<MeltReceipt, MeltError> =>
      Effect.gen(function* () {
        let lastState: QuoteState = "PENDING";
        // A missed poll is no information; the bounded poll decides.
        const pollAnswer = Effect.map(
          Effect.result(checkQuote(exec.wallet, exec.pending)),
          Result.match({
            onFailure: () => null,
            onSuccess: (checked) => {
              const state = quoteStateOf(checked);
              if (state !== null && state !== lastState) {
                lastState = state;
                emitQuoteState(inspector, "melt", exec.pending, state);
              }
              return checked;
            },
          }),
        );
        yield* Effect.sleep(PENDING_POLL_INTERVAL);
        const answer = yield* pollUntil(pollAnswer, {
          attempts: PENDING_POLL_ATTEMPTS,
          interval: PENDING_POLL_INTERVAL,
          settled: (answer) => {
            const state = answer && quoteStateOf(answer);
            return state === "PAID" || state === "UNPAID";
          },
        });
        return yield* settleQuoteState(exec.wallet, exec.pending, answer);
      });

    const settleMeltResponse = (
      exec: MeltExecution,
      response: MeltProofsResponse<MeltQuoteBolt11Response>,
    ): Effect.Effect<MeltReceipt, MeltError> =>
      Effect.gen(function* () {
        const state = quoteStateOf(response.quote);
        if (state !== null)
          emitQuoteState(inspector, "melt", exec.pending, state);
        if (state === "PAID") {
          const change = Array.isArray(response.change)
            ? toDomainProofs(response.change)
            : null;
          return yield* finishPaid(
            exec.pending,
            change === null
              ? yield* reclaimBlankChange(exec.wallet, exec.pending)
              : { proofs: change, amount: totalAmount(change) },
            response.quote,
          );
        }
        if (state === "UNPAID") {
          return yield* settleQuoteState(
            exec.wallet,
            exec.pending,
            response.quote,
          );
        }
        return yield* awaitPendingSettlement(exec);
      });

    // A concurrent quote check can settle the payment before the mint rejects the POST.
    const resolveMeltError = (
      exec: MeltExecution,
      failure: MintRejected | MintUnreachable,
    ): Effect.Effect<MeltReceipt, MeltError> =>
      Effect.gen(function* () {
        const checked = yield* Effect.result(
          checkQuote(exec.wallet, exec.pending).pipe(
            boundedRead(exec.pending.mint),
          ),
        );
        const answer = Result.isSuccess(checked) ? checked.success : null;
        const state = answer && quoteStateOf(answer);
        if (state !== null)
          emitQuoteState(inspector, "melt", exec.pending, state);
        if (state === "UNPAID" && failure._tag === "MintRejected") {
          yield* releaseInputs(
            exec.pending,
            "failed",
            "melt-rejected",
            encodeMeltError(failure),
          );
          return yield* Effect.fail(failure);
        }
        return yield* settleCheckedState(exec.wallet, exec.pending, answer);
      });

    /**
     * Burns `blanks` slots from the counter `start` yields, under the
     * counter lock, and returns the first: the mint keeps every blank it
     * saw — signed or not — so later derivations must never revisit them.
     */
    const reserveBlanks = (
      scope: CounterScope,
      blanks: number,
      start: Effect.Effect<number>,
      options?: KeyLeaseOptions,
    ): Effect.Effect<number, CounterLockTimeout> =>
      withCounterLock(
        kv,
        scope,
        options,
      )(
        Effect.tap(start, (counter) =>
          advanceCounterTo(kv, inspector, scope, counter + blanks, "used"),
        ),
      );

    /**
     * Each attempt's blank slot is in the record and its full blank range
     * burnt before the request reaches the mint, so a restore after the
     * melt reproduces exactly this accounting. `createRecord` reserved the
     * first attempt's range; a collision retry reserves past it.
     */
    const executeMelt = (
      started: MeltExecution,
    ): Effect.Effect<MeltReceipt, MeltError> =>
      Effect.gen(function* () {
        const scope = counterScopeOf(started.pending);
        const blanks = blankOutputCount(
          started.pending.inputsTotal - started.pending.amount,
        );
        let exec = started;
        let reservedCounter: number | null = exec.pending.counter;
        let lastCollision: unknown = null;
        for (let attempt = 0; attempt < MAX_MELT_ATTEMPTS; attempt += 1) {
          const counter =
            reservedCounter ??
            (yield* reserveBlanks(
              scope,
              blanks,
              nextCounter(ctx, exec.wallet, scope),
            ));
          if (counter !== exec.pending.counter) {
            exec = {
              ...exec,
              pending: yield* records.withCounter(exec.pending, counter),
            };
          }
          const outcome = yield* Effect.result(
            Effect.tryPromise({
              try: () =>
                exec.wallet.meltProofsBolt11(
                  exec.raw,
                  [...exec.inputs],
                  undefined,
                  { type: "deterministic", counter },
                ),
              catch: (error): unknown => error,
            }),
          );
          if (Result.isSuccess(outcome)) {
            return yield* settleMeltResponse(exec, outcome.success);
          }
          const raw = outcome.failure;
          if (isRecoverableOutputCollision(raw)) {
            lastCollision = raw;
            if (attempt + 1 === MAX_MELT_ATTEMPTS) break;
            const retryCounter = yield* Effect.result(
              reserveBlanks(
                scope,
                blanks,
                recoverFromCollision(
                  {
                    kv,
                    inspector,
                    wallet: exec.wallet,
                    scope,
                    fallbackBump: MELT_COLLISION_FALLBACK_BUMP,
                  },
                  counter,
                  raw,
                ),
              ),
            );
            if (Result.isFailure(retryCounter)) {
              // The last attempt was definitively rejected by the mint.
              yield* releaseInputs(exec.pending, "failed", "melt-rejected");
              return yield* Effect.fail(retryCounter.failure);
            }
            reservedCounter = retryCounter.success;
            continue;
          }
          return yield* resolveMeltError(
            exec,
            classifyMintError(scope.mint, raw),
          );
        }
        const failure = classifyMintError(scope.mint, lastCollision);
        yield* releaseInputs(
          exec.pending,
          "failed",
          "melt-rejected",
          encodeMeltError(failure),
        );
        return yield* Effect.fail(failure);
      });

    /** A melt this store sent for the quote, which paying again would overwrite. */
    const sentBefore = (quote: MeltQuote): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        if (yield* records.hasLegacy(quote.mint, quote.quoteId)) return true;
        return (yield* operationStore.loadAll).some(
          (operation) =>
            operation.kind === "melt" &&
            operation.mint === quote.mint &&
            operation.quoteId === quote.quoteId &&
            (operation.status === "pending" || operation.status === "paid"),
        );
      });

    /**
     * Pays `quote` holding its lease from before the record exists until
     * the melt settles or is handed over, so a resume pass in this context,
     * woken by the new record, leaves it alone. A quote the caller supplied
     * may already have a melt here that still reads UNPAID at the mint; only
     * a fresh quote is sure to have none.
     */
    const withQuoteLease =
      (target: MeltTarget, quote: MeltQuote) =>
      <A, E, R>(
        pay: Effect.Effect<A, E, R>,
      ): Effect.Effect<A, E | PaymentFailed, R> => {
        const notSent = (detail: string) =>
          new PaymentFailed({
            mint: quote.mint,
            quoteId: quote.quoteId,
            detail,
          });
        return Effect.gen(function* () {
          if (target.quoteId !== undefined && (yield* sentBefore(quote))) {
            return yield* notSent(
              "the melt quote was already sent; nothing was sent",
            );
          }
          return yield* pay;
        }).pipe(
          withKeyLease(kv, meltLockKey(quote)),
          Effect.catchIf(
            (error) => error instanceof LeaseLockTimeout,
            () =>
              Effect.fail(
                notSent("the melt quote is being settled; nothing was sent"),
              ),
          ),
        );
      };

    /** Price the payment without touching any stored proof. */
    const quote = (draft: MeltDraft): Effect.Effect<MeltQuote, MeltError> =>
      Effect.gen(function* () {
        const wallet = yield* instances.get(draft.mint, sat);
        return (yield* createQuoteAt(wallet, draft)).quote;
      }).pipe(
        // The invoice never reaches the inspector; the quote holds no secrets.
        inspectOperation(inspector, "melt.quote", { mint: draft.mint }),
      );

    /** The quote to pay: fetched or re-checked, unexpired and `UNPAID`. */
    const payableQuote = (
      wallet: LoadedWallet,
      target: MeltTarget,
    ): Effect.Effect<
      { raw: MeltQuoteBolt11Response; quote: MeltQuote },
      MeltError
    > =>
      Effect.gen(function* () {
        const quoteId = target.quoteId;
        const priced =
          quoteId === undefined
            ? yield* createQuoteAt(wallet, target)
            : yield* Effect.gen(function* () {
                const raw = yield* Effect.tryPromise({
                  try: () => wallet.checkMeltQuoteBolt11(quoteId),
                  catch: (error) => classifyMintError(target.mint, error),
                });
                // BOLT11 is bech32, so case-insensitive; mints may return it lowercased.
                if (raw.request.toLowerCase() !== target.invoice.toLowerCase())
                  return yield* new MintRejected({
                    mint: target.mint,
                    code: null,
                    detail: "melt quote does not match invoice",
                  });
                return { raw, quote: yield* toMeltQuote(target.mint, raw) };
              });
        const { quote } = priced;
        if (quoteStateOf(priced.raw) !== "UNPAID") {
          return yield* new PaymentFailed({
            mint: quote.mint,
            quoteId: quote.quoteId,
            detail: "the melt quote is not unpaid; nothing was sent",
          });
        }
        if (quote.expiresAt !== null && (yield* nowSeconds) > quote.expiresAt) {
          return yield* new QuoteExpired({
            quoteId: quote.quoteId,
            mint: target.mint,
          });
        }
        return priced;
      });

    /**
     * The proofs a swap of `amount` spends, chosen up front so its input fee
     * is known: the swap picks among these alone, so it pays at most their
     * fee. Fails before anything moves: with `MaxTotalExceeded` when the
     * inputs it mints plus that fee exceed `limit.maxTotal`, with
     * `PaymentFailed` when a proof's keyset fee is unknown.
     */
    const offerWithin = (
      wallet: LoadedWallet,
      spendable: ReadonlyArray<StoredProof>,
      amount: number,
      limit: { readonly maxTotal: number; readonly quoteId: QuoteId },
      mint: MintUrl,
    ): Effect.Effect<
      ReadonlyArray<StoredProof>,
      PaymentFailed | MaxTotalExceeded
    > =>
      Effect.gen(function* () {
        const notSent = (detail: string) =>
          new PaymentFailed({ mint, quoteId: limit.quoteId, detail });
        const required = feeInclusiveTotal(wallet, amount);
        const { send } = yield* Effect.try({
          try: () =>
            wallet.selectProofsToSend(
              spendable.map(toDomainProof),
              required,
              true,
            ),
          catch: (error) =>
            notSent(
              `the melt inputs could not be priced (${errorMessage(error, "unknown keyset")}); nothing was sent`,
            ),
        });
        const chosen = new Set(send.map((proof) => proof.secret));
        const offered = spendable.filter((proof) => chosen.has(proof.secret));
        if (offered.length === 0) return spendable;
        const total = required + inputFeeForProofs(wallet, send);
        if (total > limit.maxTotal) {
          return yield* new MaxTotalExceeded({
            mint,
            total: Amount.make(total),
            maxTotal: Amount.make(limit.maxTotal),
          });
        }
        return offered;
      });

    const spendContextAt = (
      wallet: LoadedWallet,
      mint: MintUrl,
    ): SpendContext => ({
      kv,
      proofStore,
      inspector,
      wallet,
      mint,
      unit: sat,
      reason: "melt",
    });

    /**
     * Swaps `amount` out of the balance at the scope's mint, fee-inclusive:
     * melt inputs must also cover their own cashu input fee, or the mint
     * rejects them as short.
     */
    const fundInputs = (
      wallet: LoadedWallet,
      scope: CounterScope,
      amount: number,
      limit?: { readonly maxTotal: number; readonly quoteId: QuoteId },
      selection?: SpendSelection,
    ): Effect.Effect<FundedInputs, MeltError> =>
      Effect.gen(function* () {
        const spendContext = spendContextAt(wallet, scope.mint);
        const { spendable, available } =
          selection ?? (yield* selectSpendableProofs(spendContext));
        if (available < amount) {
          return yield* new InsufficientFunds({
            mint: scope.mint,
            required: Amount.make(amount),
            available: NonNegativeAmount.make(available),
          });
        }
        const offered =
          limit === undefined
            ? spendable
            : yield* offerWithin(wallet, spendable, amount, limit, scope.mint);
        const swapped = yield* swapProofsForAmount(
          { ...ctx, wallet, scope },
          {
            amount: Amount.make(amount),
            proofs: offered.map(toDomainProof),
            available: totalAmount(offered),
            includeFees: true,
          },
        );
        const inputs = toDomainProofs(swapped.send);
        if (inputs === null || inputs.length === 0) {
          return yield* malformedSwapProofs(scope.mint);
        }
        const kept = swapped.keep.reduce(
          (sum, p) => sum + p.amount.toNumber(),
          0,
        );
        const swapFee = NonNegativeAmount.make(
          totalAmount(offered) - totalAmount(inputs) - kept,
        );
        return { spendContext, spendable: offered, swapped, inputs, swapFee };
      });

    /**
     * Books funded inputs under the melt record in one write: the inputs
     * `held`, the remainder `available`, the consumed sources `spent`.
     */
    const holdFunded = (
      funded: FundedInputs,
      pending: PendingMelt,
      scoped?: readonly StoredProof[],
    ): Effect.Effect<void, MintRejected> =>
      Effect.gen(function* () {
        const source = scoped && {
          id: pending.sourceOperationId ?? pending.id,
          proofs: scoped,
        };
        const held = toNewProofs(
          funded.swapped.send,
          pending.mint,
          sat,
          "held",
          pending.id,
          source?.id,
        );
        if (held === null) return yield* malformedSwapProofs(pending.mint);
        const outcome = yield* settleSwap(
          funded.spendContext,
          funded.spendable,
          funded.swapped,
          "melt-keep",
          [{ proofs: held, reason: "melt" }],
          source,
        );
        if (outcome === null) return yield* malformedSwapProofs(pending.mint);
      });

    /** The record names the first attempt's blank range, reserved before it lands. */
    const createRecord = (
      wallet: LoadedWallet,
      scope: CounterScope,
      target: MeltTarget,
      quote: MeltQuote,
      inputs: ReadonlyArray<Proof>,
      envelope: TokenText | null,
      swapFee: NonNegativeAmount,
      sourceOperationId?: OperationId,
    ) =>
      Effect.gen(function* () {
        const inputsTotal = totalAmount(inputs);
        const counter = yield* reserveBlanks(
          scope,
          blankOutputCount(inputsTotal - quote.amount),
          nextCounter(ctx, wallet, scope),
          // Do not wait on a busy lock before booking the swapped inputs.
          { acquireTimeoutMs: 0 },
        ).pipe(
          Effect.catchTag("CounterLockTimeout", () => Effect.succeed(null)),
        );
        return yield* records.create({
          quoteId: quote.quoteId,
          sourceOperationId,
          mint: scope.mint,
          unit: sat,
          keysetId: scope.keysetId,
          invoice: target.invoice,
          amount: quote.amount,
          feeReserve: quote.feeReserve,
          inputsTotal: Amount.make(inputsTotal),
          swapFee,
          expiresAt: quote.expiresAt,
          createdAt: UnixSeconds.make(yield* nowSeconds),
          counter,
          envelope,
        });
      });

    const scopeAt = (wallet: LoadedWallet, mint: MintUrl) =>
      Effect.map(
        boundKeysetId(mint, wallet),
        (keysetId): CounterScope => ({
          mint,
          unit: sat,
          keysetId,
        }),
      );

    const melt = (draft: MeltDraft): Effect.Effect<MeltReceipt, MeltError> =>
      Effect.gen(function* () {
        const wallet = yield* instances.get(draft.mint, sat);
        const scope = yield* scopeAt(wallet, draft.mint);
        const [{ raw, quote }, selection] = yield* Effect.all(
          [
            payableQuote(wallet, draft),
            selectSpendableProofs(
              spendContextAt(wallet, scope.mint),
              draft.sourceProofIds,
            ),
          ],
          { concurrency: 2 },
        );
        return yield* Effect.gen(function* () {
          const funded = yield* fundInputs(
            wallet,
            scope,
            quote.amount + quote.feeReserve,
            draft.maxTotal === undefined
              ? undefined
              : { maxTotal: draft.maxTotal, quoteId: quote.quoteId },
            selection,
          );
          // The record, its held inputs, and the remainder all land before
          // the consumed sources are marked spent, so the funds are never
          // outside the store and a crash from here on is resumable.
          const pending = yield* createRecord(
            wallet,
            scope,
            draft,
            quote,
            funded.inputs,
            null,
            funded.swapFee,
            draft.sourceProofIds ? draft.sourceOperationId : undefined,
          );
          yield* holdFunded(
            funded,
            pending,
            draft.sourceProofIds ? selection.spendable : undefined,
          );
          return yield* executeMelt({
            wallet,
            raw,
            inputs: funded.inputs,
            pending,
          });
        }).pipe(withQuoteLease(draft, quote));
      }).pipe(
        // Neither the invoice nor the preimage reaches the inspector.
        inspectOperationWith(
          inspector,
          "melt.melt",
          { mint: draft.mint },
          withoutPreimage,
        ),
      );

    /**
     * Pays an invoice for exactly the envelope's amount with the envelope's
     * proofs; balance at the same mint covers only the fee reserve and input
     * fees. A melt that does not pay leaves the proofs in the envelope.
     */
    const meltEnvelope = (
      draft: EnvelopeMeltDraft,
    ): Effect.Effect<MeltReceipt, EnvelopeMeltError> =>
      withEnvelopeLease(
        kv,
        draft,
      )(
        Effect.gen(function* () {
          const notFound = new EnvelopeNotFound({
            mint: draft.mint,
            key: draft.key,
          });
          const envelope = yield* loadEnvelope(
            ctx,
            draft.mint,
            firstEnvelopeSecret(bip39Seed, draft.key),
          );
          if (envelope === null || envelope.operation.status !== "pending") {
            return yield* notFound;
          }
          const held = heldRowsOf(
            yield* storedRowsOf(proofStore, envelope),
            envelope,
          );
          if (held.length !== envelope.proofs.length) return yield* notFound;

          const wallet = yield* instances.get(draft.mint, sat);
          const scope = yield* scopeAt(wallet, draft.mint);
          const [{ raw, quote }, selection] = yield* Effect.all(
            [
              payableQuote(wallet, draft),
              Effect.result(
                draft.envelopeOnly
                  ? Effect.succeed({ spendable: [], available: 0 })
                  : selectSpendableProofs(spendContextAt(wallet, scope.mint)),
              ),
            ],
            { concurrency: 2 },
          );
          if (quote.amount !== envelope.operation.amount) {
            return yield* new PaymentFailed({
              mint: draft.mint,
              quoteId: quote.quoteId,
              detail: "the invoice does not ask for the envelope's amount",
            });
          }
          return yield* Effect.gen(function* () {
            const extra =
              quote.feeReserve + inputFeeForProofs(wallet, envelope.proofs);
            const funded =
              extra > 0
                ? yield* fundInputs(
                    wallet,
                    scope,
                    extra,
                    undefined,
                    yield* Effect.fromResult(selection),
                  )
                : null;
            const inputs = [...envelope.proofs, ...(funded?.inputs ?? [])];
            const pending = yield* createRecord(
              wallet,
              scope,
              draft,
              quote,
              inputs,
              envelope.tokenText,
              funded?.swapFee ?? NonNegativeAmount.make(0),
            );
            yield* setProofState(ctx, held, "held", "melt", pending.id);
            if (funded) yield* holdFunded(funded, pending);
            return yield* executeMelt({
              wallet,
              raw,
              inputs,
              pending,
            });
          }).pipe(withQuoteLease(draft, quote));
        }),
      ).pipe(
        inspectOperationWith(
          inspector,
          "melt.meltEnvelope",
          { mint: draft.mint, key: draft.key },
          withoutPreimage,
        ),
      );

    /**
     * The most paying `priced` can take from the balance. Reads the stored
     * `available` proofs without a NUT-07 check, so no proof changes state.
     */
    const cost = (
      priced: MeltQuote,
    ): Effect.Effect<MeltCost, MintUnreachable | MintRejected> =>
      Effect.gen(function* () {
        const wallet = yield* instances.get(priced.mint, sat);
        const available = proofsAt(
          yield* proofStore.loadUnspent,
          priced.mint,
          sat,
        ).filter((proof) => proof.state === "available");
        const invoiceTotal = priced.amount + priced.feeReserve;
        const maxTotal =
          feeInclusiveTotal(wallet, invoiceTotal) +
          inputFeeForProofs(wallet, available.map(toDomainProof));
        return new MeltCost({
          quote: priced,
          inputFee: NonNegativeAmount.make(maxTotal - invoiceTotal),
          maxTotal: Amount.make(maxTotal),
        });
      }).pipe(inspectOperation(inspector, "melt.cost", { mint: priced.mint }));

    const status = (priced: MeltQuote) =>
      Effect.gen(function* () {
        const wallet = yield* instances.get(priced.mint, sat);
        const raw = yield* checkQuote(wallet, priced);
        const state = quoteStateOf(raw);
        if (state !== null) emitQuoteState(inspector, "melt", priced, state);
        return state;
      });

    const resultOf = (
      pending: PendingMelt,
      status: MeltResumeResult["status"],
      receipt: MeltReceipt | null,
    ): MeltResumeResult =>
      new MeltResumeResult({
        quoteId: pending.quoteId,
        mint: pending.mint,
        operationId: pending.id,
        amount: pending.amount,
        status,
        receipt,
      });

    /**
     * One persisted record. Only the mint's own answer moves it: PAID
     * finishes the melt, UNPAID past the grace window returns the inputs,
     * PENDING keeps both. A mint that will not load or answer says nothing
     * about the payment, so the record is kept — quote expiry is not an
     * unlock deadline. A quote another context holds is skipped as pending,
     * and a record it closed meanwhile yields no result.
     */
    const resumeOne = (
      listed: PendingMelt,
    ): Effect.Effect<MeltResumeResult | null> =>
      Effect.gen(function* () {
        const pending = yield* records.read(listed.mint, listed.quoteId);
        if (pending === null) return null;
        const wallet = yield* instances.get(pending.mint, pending.unit);
        const answer = yield* checkQuote(wallet, pending).pipe(
          boundedRead(pending.mint),
        );
        const state = quoteStateOf(answer);
        if (state !== null) emitQuoteState(inspector, "melt", pending, state);
        if (state === "PAID" && changeSlotKnown(pending)) {
          const change = yield* reclaimBlankChange(wallet, pending).pipe(
            boundedRead(pending.mint),
          );
          return resultOf(
            pending,
            "paid",
            yield* finishPaid(pending, change, answer),
          );
        }
        const settled = yield* Effect.result(
          settleCheckedState(wallet, pending, answer),
        );
        if (Result.isSuccess(settled)) {
          return resultOf(pending, "paid", settled.success);
        }
        switch (settled.failure._tag) {
          case "PaymentFailed":
            return resultOf(pending, "unpaid", null);
          case "PaymentPending":
            return resultOf(pending, "pending", null);
          default:
            return yield* Effect.fail(settled.failure);
        }
      }).pipe(
        inspectOperationWith(
          inspector,
          "melt.resume",
          {
            mint: listed.mint,
            quoteId: listed.quoteId,
            operationId: listed.id,
          },
          redactResumeResult,
        ),
        Effect.catch(() =>
          Effect.succeed(resultOf(listed, "unresolved", null)),
        ),
        withKeyLease(kv, meltLockKey(listed), { acquireTimeoutMs: 0 }),
        Effect.catchTag("LeaseLockTimeout", () =>
          Effect.succeed(resultOf(listed, "pending", null)),
        ),
      );

    const resumePending: Effect.Effect<ReadonlyArray<MeltResumeResult>> =
      Effect.gen(function* () {
        const results: MeltResumeResult[] = [];
        for (const listed of yield* records.readAll) {
          const result = yield* resumeOne(listed);
          if (result !== null) results.push(result);
        }
        for (const [melt, inputs] of yield* lateInputs) {
          // An envelope text that does not decode leaves its inputs held.
          yield* Effect.ignore(settleClosedInputs(melt, inputs));
        }
        return results;
      }).pipe(
        inspectOperationWith(inspector, "melt.resumePending", {}, (results) =>
          results.map(redactResumeResult),
        ),
      );

    return {
      quote,
      cost,
      melt,
      meltEnvelope,
      status,
      resumePending,
    } as const;
  }),
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(WalletInstances.layer),
  );
}
