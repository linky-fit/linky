import type { OutputDataLike, OutputType, SendResponse } from "@cashu/cashu-ts";
import { Effect, Result } from "effect";
import {
  InsufficientFunds,
  MaxTotalExceeded,
  MintRejected,
} from "../domain/errors";
import type { MintUnreachable } from "../domain/errors";
import { Amount, NonNegativeAmount } from "../domain/primitives";
import type {
  CurrencyUnit,
  MintUrl,
  OperationId,
  ProofId,
} from "../domain/primitives";
import type { P2pkPubkey } from "../domain/p2pk";
import type { InspectorService } from "../inspector/Inspector";
import {
  boundKeysetId,
  classifyMintError,
} from "../mint/internal/WalletInstances";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import { inputFeeForProofs } from "../mint/internal/keysetFees";
import type { KeyValueStoreService } from "../ports/KeyValueStore";
import type { OperationStoreService } from "../ports/OperationStore";
import type { ProofStoreService, StoredProof } from "../ports/ProofStore";
import type { Proof } from "../token/domain";
import { recoverFromCollision } from "./collisionRecovery";
import {
  advanceCounterTo,
  nextCounter,
  SWAP_OUTPUT_BLOCK,
  withCounterLock,
} from "./counters";
import type { CounterScope } from "./counters";
import type { CounterLockTimeout } from "../domain/errors";
import { errorMessage } from "./errorMessage";
import {
  isInsufficientBalanceError,
  isRecoverableOutputCollision,
} from "./outputCollisions";
import {
  hasSwapAttempt,
  reclaimLostSwap,
  recordSwapAttempt,
  removeSwapAttempt,
} from "./lostSwap";
import {
  bookProofs,
  availableProofsAt,
  setProofState,
  toDomainProof,
  toNewProofs,
  totalAmount,
} from "./proofs";
import type { ProofInsert } from "./proofs";
import { checkProofStates, spentSecrets, unspentProofs } from "./proofStates";

/**
 * Shared machinery for operations that spend `available` proofs (send,
 * melt, autoswap): source selection with the NUT-07 pre-filter, the
 * deterministic swap that turns the pool into exact-amount proofs, and the
 * bookkeeping that settles the swap's inputs and change in the inventory.
 */

const MAX_SWAP_ATTEMPTS = 5;
/** A failed attempt may have burned both blocks. */
const COLLISION_FALLBACK_BUMP = SWAP_OUTPUT_BLOCK * 2;

export const malformedSwapProofs = (mint: MintUrl): MintRejected =>
  new MintRejected({
    mint,
    code: null,
    detail: "mint returned malformed proofs from the swap",
  });

export interface SwapContext {
  readonly operationStore: OperationStoreService;
  readonly kv: KeyValueStoreService;
  readonly proofStore: ProofStoreService;
  readonly inspector: InspectorService;
  readonly wallet: LoadedWallet;
  readonly scope: CounterScope;
}

export interface SpendContext {
  readonly kv: KeyValueStoreService;
  readonly proofStore: ProofStoreService;
  readonly inspector: InspectorService;
  readonly wallet: LoadedWallet;
  readonly mint: MintUrl;
  readonly unit: CurrencyUnit;
  /** Inspector reason for proofs the pre-filter marks spent. */
  readonly reason: string;
}

export interface SpendSelection {
  /** Confirmed-unspent `available` proofs, offered to the swap. */
  readonly spendable: ReadonlyArray<StoredProof>;
  /** Sum of `spendable`. */
  readonly available: number;
}

/**
 * The spendable pool at one mint: `available` proofs, NUT-07 checked, after
 * reclaiming a swap whose response was lost. Proofs the mint reports spent
 * are marked so — definitive spend knowledge sticks even when the operation
 * itself fails afterwards. `PENDING`, unanswered, and unrecognized proofs
 * stay `available` and are simply not offered.
 */
export const selectSpendableProofs = (
  ctx: SpendContext,
  sourceProofIds?: ReadonlyArray<ProofId>,
): Effect.Effect<
  SpendSelection,
  MintUnreachable | MintRejected | CounterLockTimeout
> =>
  Effect.gen(function* () {
    const scope: CounterScope = {
      mint: ctx.mint,
      unit: ctx.unit,
      keysetId: yield* boundKeysetId(ctx.mint, ctx.wallet),
    };
    if (yield* hasSwapAttempt(ctx.kv, scope)) {
      yield* withCounterLock(ctx.kv, scope)(reclaimLostSwap({ ...ctx, scope }));
    }
    const candidates = availableProofsAt(
      yield* ctx.proofStore.loadUnspent,
      ctx.mint,
      ctx.unit,
      sourceProofIds,
    );
    const domain = candidates.map(toDomainProof);
    const states = yield* checkProofStates(ctx.wallet, ctx.mint, domain);
    const spent = spentSecrets(domain, states);
    const unspent = new Set(
      unspentProofs(domain, states).map((proof) => proof.secret),
    );
    yield* setProofState(
      ctx,
      candidates.filter((proof) => spent.has(proof.secret)),
      "spent",
      ctx.reason,
      null,
    );
    const spendable = candidates.filter((proof) => unspent.has(proof.secret));
    return { spendable, available: totalAmount(spendable) };
  });

/**
 * The proofs a swap minting `required` spends, chosen up front so its input
 * fee is known: the swap picks among these alone, so it pays at most their
 * fee. Fails before anything moves: with `MaxTotalExceeded` when `required`
 * plus that fee exceeds `maxTotal`, with `unpriceable` when a proof's keyset
 * fee is unknown.
 */
export const offerWithin = <E>(
  wallet: LoadedWallet,
  mint: MintUrl,
  spendable: ReadonlyArray<StoredProof>,
  required: number,
  maxTotal: Amount,
  unpriceable: (detail: string) => E,
): Effect.Effect<ReadonlyArray<StoredProof>, E | MaxTotalExceeded> =>
  Effect.gen(function* () {
    const { send } = yield* Effect.try({
      try: () =>
        wallet.selectProofsToSend(spendable.map(toDomainProof), required, true),
      catch: (error) =>
        unpriceable(
          `the inputs could not be priced (${errorMessage(error, "unknown keyset")}); nothing was sent`,
        ),
    });
    const chosen = new Set(send.map((proof) => proof.secret));
    const offered = spendable.filter((proof) => chosen.has(proof.secret));
    if (offered.length === 0) return spendable;
    const total = required + inputFeeForProofs(wallet, send);
    if (total > maxTotal) {
      return yield* new MaxTotalExceeded({
        mint,
        total: Amount.make(total),
        maxTotal,
      });
    }
    return offered;
  });

export interface SwapRequest {
  readonly amount: Amount;
  readonly proofs: ReadonlyArray<Proof>;
  /** Sum of `proofs`; reported on `InsufficientFunds`. */
  readonly available: number;
  /** Make the send outputs also cover their own input fee at the mint. */
  readonly includeFees?: boolean;
  /**
   * Send outputs the caller derived itself (an envelope) instead of counter
   * ones. A collision on them, once the mint has signed them, is not the
   * counter's, so the swap stops instead of moving the counter.
   */
  readonly fixedSend?: {
    readonly outputs: ReadonlyArray<OutputDataLike>;
    readonly alreadySigned: Effect.Effect<boolean>;
  };
  /**
   * Locks the send outputs to this key (NUT-11). Their secrets are random,
   * so they consume no counter slots and no restore finds them.
   */
  readonly lockSendTo?: P2pkPubkey;
}

const sendOutputType = (request: SwapRequest, counter: number): OutputType => {
  if (request.fixedSend !== undefined) {
    return { type: "custom", data: [...request.fixedSend.outputs] };
  }
  if (request.lockSendTo !== undefined) {
    return { type: "p2pk", options: { pubkey: request.lockSendTo } };
  }
  return { type: "deterministic", counter };
};

/**
 * Swaps `amount` out of the offered proofs with disjoint send/keep
 * deterministic counter blocks, recovering counter collisions under the
 * lease-locked counter. The counter is advanced past the full send block
 * plus every fresh keep output before the response is returned. Each
 * attempt is recorded before its request leaves and settled by the next
 * spend when no answer arrives; while an earlier unanswered attempt stays
 * unresolved, new attempts go out unrecorded instead of replacing it.
 */
export const swapProofsForAmount = (
  ctx: SwapContext,
  request: SwapRequest,
): Effect.Effect<
  SendResponse & { readonly counterAfterSwap?: number },
  InsufficientFunds | MintUnreachable | MintRejected | CounterLockTimeout
> =>
  withCounterLock(
    ctx.kv,
    ctx.scope,
  )(
    Effect.gen(function* () {
      const offeredSecrets = new Set(
        request.proofs.map((proof) => proof.secret),
      );
      const { fixedSend } = request;
      let guarded = yield* reclaimLostSwap(ctx);
      let counter = yield* nextCounter(ctx, ctx.wallet, ctx.scope);
      let lastCollision: unknown = null;
      for (let attempt = 0; attempt < MAX_SWAP_ATTEMPTS; attempt += 1) {
        const send = sendOutputType(request, counter);
        const sendCounter = send.type === "deterministic" ? counter : null;
        const keepCounter =
          sendCounter === null ? counter : counter + SWAP_OUTPUT_BLOCK;
        const outcome = yield* Effect.result(
          Effect.tryPromise({
            try: () =>
              ctx.wallet.prepareSwapToSend(
                request.amount,
                [...request.proofs],
                request.includeFees === true
                  ? { includeFees: true }
                  : undefined,
                { send, keep: { type: "deterministic", counter: keepCounter } },
              ),
            catch: (error): unknown => error,
          }).pipe(
            Effect.tap((preview) =>
              guarded
                ? recordSwapAttempt(
                    ctx,
                    request.proofs,
                    preview,
                    sendCounter,
                    keepCounter,
                  )
                : Effect.void,
            ),
            Effect.flatMap((preview) =>
              Effect.tryPromise({
                try: () => ctx.wallet.completeSwap(preview),
                catch: (error): unknown => error,
              }),
            ),
          ),
        );
        if (Result.isSuccess(outcome)) {
          const swapped = outcome.success;
          // Keep mixes fresh change with passthrough inputs; only the
          // fresh ones consumed keep-block counters.
          const freshKeepCount = swapped.keep.filter(
            (proof) => !offeredSecrets.has(proof.secret),
          ).length;
          const counterAfterSwap = keepCounter + freshKeepCount;
          yield* advanceCounterTo(
            ctx.kv,
            ctx.inspector,
            ctx.scope,
            counterAfterSwap,
            "used",
          );
          if (guarded) yield* removeSwapAttempt(ctx);
          return sendCounter === null && freshKeepCount === 0
            ? swapped
            : { ...swapped, counterAfterSwap };
        }
        const raw = outcome.failure;
        // A cashu error means the mint processed the request (a cashu-ts retry
        // can return one after the first request ran), so its inputs tell
        // whether the swap ran. Any other failure may precede a request still
        // queued at the mint, so the next spend settles the record.
        const failure = classifyMintError(ctx.scope.mint, raw);
        if (
          guarded &&
          failure._tag === "MintRejected" &&
          failure.code !== null
        ) {
          guarded = yield* reclaimLostSwap(ctx).pipe(
            Effect.orElseSucceed(() => false),
          );
        }
        if (isInsufficientBalanceError(raw)) {
          return yield* new InsufficientFunds({
            mint: ctx.scope.mint,
            required: request.amount,
            available: NonNegativeAmount.make(request.available),
          });
        }
        if (
          !isRecoverableOutputCollision(raw) ||
          (fixedSend !== undefined && (yield* fixedSend.alreadySigned))
        ) {
          return yield* Effect.fail(failure);
        }
        lastCollision = raw;
        counter = yield* recoverFromCollision(
          {
            kv: ctx.kv,
            inspector: ctx.inspector,
            wallet: ctx.wallet,
            scope: ctx.scope,
            fallbackBump: COLLISION_FALLBACK_BUMP,
          },
          counter,
          raw,
        );
      }
      return yield* Effect.fail(
        classifyMintError(ctx.scope.mint, lastCollision),
      );
    }),
  );

export interface SwapOutcome {
  /** Fresh change the swap minted, now `available`. */
  readonly freshKeep: ReadonlyArray<StoredProof>;
  /** Offered proofs the swap consumed. */
  readonly consumed: ReadonlyArray<StoredProof>;
  /** Sum of every keep proof — fresh change plus passthrough inputs. */
  readonly keepAmount: number;
}

/**
 * Books a swap in one write: fresh change `available`, the consumed inputs
 * `spent`, and the `alongside` proofs the swap produced for the caller, so
 * the funds are never outside the store. A scoped melt links unused proofs
 * without changing their state. `null` when the mint handed back malformed change;
 * the `alongside` proofs are then booked alone.
 */
export const settleSwap = (
  ctx: SpendContext,
  offered: ReadonlyArray<StoredProof>,
  swapped: SendResponse,
  reason: string,
  alongside: ReadonlyArray<ProofInsert> = [],
  source?: { id: OperationId; proofs: readonly StoredProof[] },
): Effect.Effect<SwapOutcome | null> =>
  Effect.gen(function* () {
    const offeredSecrets = new Set(offered.map((proof) => proof.secret));
    const keepSecrets = new Set(swapped.keep.map((proof) => proof.secret));
    const fresh = toNewProofs(
      swapped.keep.filter((proof) => !offeredSecrets.has(proof.secret)),
      ctx.mint,
      ctx.unit,
      "available",
      null,
      source?.id,
    );
    if (fresh === null) {
      yield* bookProofs(ctx, alongside);
      return null;
    }
    const consumed = offered.filter((proof) => !keepSecrets.has(proof.secret));
    const spent = new Set(consumed.map((proof) => proof.id));
    const retained = source?.proofs
      .filter((proof) => !spent.has(proof.id))
      .map(({ id }) => ({ id, patch: { sourceOperationId: source.id } }));
    const booked = yield* bookProofs(
      ctx,
      [...alongside, { proofs: fresh, reason }],
      [{ proofs: consumed, state: "spent", reason, operationId: null }],
      retained,
    );
    const freshKeep = booked.at(-1) ?? [];
    return {
      freshKeep,
      consumed,
      keepAmount: swapped.keep.reduce(
        (sum, proof) => sum + proof.amount.toNumber(),
        0,
      ),
    };
  });
