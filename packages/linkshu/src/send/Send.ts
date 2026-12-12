import { Context, Effect, Layer } from "effect";
import {
  AmountConsumedByFee,
  InsufficientFunds,
  LockingUnsupported,
} from "../domain/errors";
import { Amount, NonNegativeAmount, UnixSeconds } from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import type { CounterScope } from "../internal/counters";
import {
  insertOperation,
  inspectOperationWith,
  redactReceipt,
} from "../internal/operations";
import { toDomainProof, toNewProofs } from "../internal/proofs";
import {
  malformedSwapProofs,
  selectSpendableProofs,
  settleSwap,
  swapProofsForAmount,
} from "../internal/spend";
import { nowSeconds } from "../internal/time";
import { sat } from "../internal/units";
import {
  feeInclusiveTotal,
  inputFeeForAmount,
} from "../mint/internal/keysetFees";
import {
  boundKeysetId,
  WalletInstances,
} from "../mint/internal/WalletInstances";
import { KeyValueStore } from "../ports/KeyValueStore";
import { NewOperation, OperationStore } from "../ports/OperationStore";
import { ProofStore } from "../ports/ProofStore";
import { supportsP2pk } from "../mint/internal/nutSupport";
import { encodeCashuProofs } from "../token/internal/cashuProofs";
import { SendReceipt } from "./domain";
import type { SendDraft, SendError } from "./domain";

/**
 * Sending is one call: select confirmed-unspent `available` proofs, swap the
 * amount out with disjoint send/keep deterministic counter blocks, store a
 * `send` transfer in the drafted status, then book in one write the send
 * proofs `handedOut` under it, the change `available` and the consumed
 * inputs `spent`. Funds are never outside the store even when the caller
 * crashes mid-flow.
 */
export class Send extends Context.Service<Send>()("linkshu/Send", {
  make: Effect.gen(function* () {
    const kv = yield* KeyValueStore;
    const proofStore = yield* ProofStore;
    const operationStore = yield* OperationStore;
    const instances = yield* WalletInstances;
    const inspector = yield* Inspector.orNoop;

    const send = (draft: SendDraft): Effect.Effect<SendReceipt, SendError> =>
      Effect.gen(function* () {
        const wallet = yield* instances.get(draft.mint, sat);
        if (draft.lockTo !== undefined && !supportsP2pk(wallet)) {
          return yield* new LockingUnsupported({ mint: draft.mint });
        }
        const keysetId = yield* boundKeysetId(draft.mint, wallet);
        const scope: CounterScope = { mint: draft.mint, unit: sat, keysetId };
        // Whoever redeems the token pays the mint's input fee on its proofs;
        // an amount that fee consumes would issue a token nobody can redeem.
        const recipientFee = inputFeeForAmount(wallet, draft.amount);
        if (
          draft.includeRecipientFee !== true &&
          draft.amount <= recipientFee
        ) {
          return yield* new AmountConsumedByFee({
            mint: draft.mint,
            amount: draft.amount,
            fee: Amount.make(recipientFee),
          });
        }
        const spendContext = {
          kv,
          proofStore,
          inspector,
          wallet,
          mint: draft.mint,
          unit: sat,
          reason: "send",
        };

        const { spendable, available } =
          yield* selectSpendableProofs(spendContext);
        const required =
          draft.includeRecipientFee === true
            ? feeInclusiveTotal(wallet, draft.amount)
            : draft.amount;
        if (available < required) {
          return yield* new InsufficientFunds({
            mint: draft.mint,
            required: Amount.make(required),
            available: NonNegativeAmount.make(available),
          });
        }

        const swapped = yield* swapProofsForAmount(
          { kv, proofStore, operationStore, inspector, wallet, scope },
          {
            amount: draft.amount,
            proofs: spendable.map(toDomainProof),
            available,
            ...(draft.lockTo === undefined ? {} : { lockSendTo: draft.lockTo }),
            ...(draft.includeRecipientFee === true
              ? { includeFees: true }
              : {}),
          },
        );
        const sendEncoded = encodeCashuProofs({
          mint: draft.mint,
          unit: sat,
          memo: draft.memo ?? null,
          proofs: swapped.send,
        });
        if (sendEncoded === null) {
          return yield* malformedSwapProofs(draft.mint);
        }

        // The transfer lands before its proofs, and its proofs land in one
        // write with the change and the consumed inputs, so a crash anywhere
        // leaves every sat accounted for.
        const transfer = yield* insertOperation(
          { operationStore, inspector },
          new NewOperation({
            kind: "send",
            status: draft.produceAs,
            mint: draft.mint,
            unit: sat,
            keysetId,
            ...(swapped.counterAfterSwap !== undefined
              ? { counterAfterSwap: swapped.counterAfterSwap }
              : {}),
            amount: sendEncoded.amount,
            feeReserve: null,
            inputsTotal: null,
            quoteId: null,
            invoice: null,
            sourceMint: null,
            counter: null,
            locked: null,
            expiresAt: null,
            createdAt: UnixSeconds.make(yield* nowSeconds),
            tokenText: sendEncoded.tokenText,
            error: null,
          }),
          "send",
        );
        const handedOut = toNewProofs(
          swapped.send,
          draft.mint,
          sat,
          "handedOut",
          transfer.id,
        );
        if (handedOut === null) return yield* malformedSwapProofs(draft.mint);
        const outcome = yield* settleSwap(
          spendContext,
          spendable,
          swapped,
          "send-change",
          [{ proofs: handedOut, reason: "send" }],
        );
        if (outcome === null) return yield* malformedSwapProofs(draft.mint);
        const feePaid = available - sendEncoded.amount - outcome.keepAmount;
        if (feePaid < 0) return yield* malformedSwapProofs(draft.mint);

        return new SendReceipt({
          operationId: transfer.id,
          tokenText: sendEncoded.tokenText,
          proofs: sendEncoded.proofs,
          mint: draft.mint,
          unit: sat,
          amount: sendEncoded.amount,
          lockTo: draft.lockTo ?? null,
          changeAmount: NonNegativeAmount.make(outcome.keepAmount),
          feePaid: NonNegativeAmount.make(feePaid),
        });
      }).pipe(
        inspectOperationWith(
          inspector,
          "send.send",
          {
            mint: draft.mint,
            amount: draft.amount,
            produceAs: draft.produceAs,
            lockTo: draft.lockTo ?? null,
          },
          redactReceipt,
        ),
      );

    return { send } as const;
  }),
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(WalletInstances.layer),
  );
}
