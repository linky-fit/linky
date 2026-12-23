import { Context, Effect, Layer } from "effect";
import {
  AmountConsumedByFee,
  InsufficientFunds,
  LockingUnsupported,
  MintRejected,
} from "../domain/errors";
import { Amount, NonNegativeAmount, UnixSeconds } from "../domain/primitives";
import type { MintUrl } from "../domain/primitives";
import type { CounterLockTimeout, MintUnreachable } from "../domain/errors";
import { Inspector } from "../inspector/Inspector";
import type { CounterScope } from "../internal/counters";
import {
  insertOperation,
  inspectOperation,
  inspectOperationWith,
  redactReceipt,
} from "../internal/operations";
import { toDomainProof, toNewProofs, totalAmount } from "../internal/proofs";
import {
  malformedSwapProofs,
  offerWithin,
  selectSpendableProofs,
  settleSwap,
  swapProofsForAmount,
} from "../internal/spend";
import type { SpendContext } from "../internal/spend";
import { nowSeconds } from "../internal/time";
import { sat } from "../internal/units";
import {
  feeInclusiveTotal,
  inputFeeForAmount,
  proofsWorthSpending,
  selectionInputFee,
} from "../mint/internal/keysetFees";
import {
  boundKeysetId,
  WalletInstances,
} from "../mint/internal/WalletInstances";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import { KeyValueStore } from "../ports/KeyValueStore";
import { NewOperation, OperationStore } from "../ports/OperationStore";
import { ProofStore } from "../ports/ProofStore";
import { supportsP2pk } from "../mint/internal/nutSupport";
import { encodeCashuProofs } from "../token/internal/cashuProofs";
import { SendCost, SendReceipt } from "./domain";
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

    /** What the swap mints for the draft: its amount, plus the recipient's fee when asked. */
    const requiredFor = (wallet: LoadedWallet, draft: SendDraft): number =>
      draft.includeRecipientFee === true
        ? feeInclusiveTotal(wallet, draft.amount)
        : draft.amount;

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
      reason: "send",
    });

    /**
     * The most sending `draft` can take from the balance: what the swap
     * mints plus its input fee, counted over every proof it could pick. Asks
     * the mint which proofs are unspent, as `send` does: a price over one the
     * mint holds back would be refused on every try. Pass its `maxTotal` to `send`.
     */
    const cost = (
      draft: SendDraft,
    ): Effect.Effect<
      SendCost,
      MintUnreachable | MintRejected | CounterLockTimeout
    > =>
      Effect.gen(function* () {
        const wallet = yield* instances.get(draft.mint, sat);
        const { spendable } = yield* selectSpendableProofs(
          spendContextAt(wallet, draft.mint),
        );
        const proofs = spendable.map(toDomainProof);
        const required = requiredFor(wallet, draft);
        return new SendCost({
          maxTotal: Amount.make(
            required + selectionInputFee(wallet, proofs, required),
          ),
          spendable: NonNegativeAmount.make(
            totalAmount(proofsWorthSpending(wallet, proofs)),
          ),
        });
      }).pipe(inspectOperation(inspector, "send.cost", { mint: draft.mint }));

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
        const spendContext = spendContextAt(wallet, draft.mint);

        const { spendable, available } =
          yield* selectSpendableProofs(spendContext);
        const required = requiredFor(wallet, draft);
        if (available < required) {
          return yield* new InsufficientFunds({
            mint: draft.mint,
            required: Amount.make(required),
            available: NonNegativeAmount.make(available),
          });
        }

        const offered =
          draft.maxTotal === undefined
            ? spendable
            : yield* offerWithin(
                wallet,
                draft.mint,
                spendable,
                required,
                draft.maxTotal,
                (detail) =>
                  new MintRejected({ mint: draft.mint, code: null, detail }),
              );
        const offeredTotal = totalAmount(offered);

        const swapped = yield* swapProofsForAmount(
          { kv, proofStore, operationStore, inspector, wallet, scope },
          {
            amount: draft.amount,
            proofs: offered.map(toDomainProof),
            available: offeredTotal,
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
          offered,
          swapped,
          "send-change",
          [{ proofs: handedOut, reason: "send" }],
        );
        if (outcome === null) return yield* malformedSwapProofs(draft.mint);
        const feePaid = offeredTotal - sendEncoded.amount - outcome.keepAmount;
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

    return { cost, send } as const;
  }),
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(WalletInstances.layer),
  );
}
