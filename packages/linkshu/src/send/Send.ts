import { Context, Effect, Layer } from "effect";
import {
  AmountConsumedByFee,
  InsufficientFunds,
  LockingUnsupported,
  MintRejected,
} from "../domain/errors";
import { Amount, NonNegativeAmount, UnixSeconds } from "../domain/primitives";
import type { KeysetId, MintUrl, TokenText } from "../domain/primitives";
import type { CounterLockTimeout, MintUnreachable } from "../domain/errors";
import { Inspector } from "../inspector/Inspector";
import type { CounterScope } from "../internal/counters";
import {
  insertOperation,
  inspectOperation,
  inspectOperationWith,
  redactReceipt,
} from "../internal/operations";
import {
  availableProofsAt,
  domainToNewProofs,
  insertProofs,
  toDomainProof,
  toNewProofs,
  totalAmount,
} from "../internal/proofs";
import { restoreOutputs } from "../internal/restoreOutputs";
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
import { replacementAmounts } from "./internal/replacementAmounts";
import type { Proof, TokenTransfer } from "../token/domain";
import { tokenProofSecrets } from "../token/codec";
import { encodeCashuProofs, encodeProofs } from "../token/internal/cashuProofs";
import { SendCost, SendReceipt } from "./domain";
import type { SendDraft, SendError } from "./domain";
import {
  earlierLockedSend,
  forgetLockedSend,
  storeLockedOutputs,
  withLockedSendTurn,
} from "./internal/lockedSend";
import type { LockedSendRef } from "./internal/lockedSend";

const sendOperation = (
  draft: SendDraft,
  token: { readonly tokenText: TokenText; readonly amount: Amount },
  createdAt: number,
  keysetId: KeysetId | null = null,
  counterAfterSwap?: number,
): NewOperation =>
  new NewOperation({
    kind: "send",
    status: draft.produceAs,
    mint: draft.mint,
    unit: sat,
    keysetId,
    ...(counterAfterSwap === undefined ? {} : { counterAfterSwap }),
    amount: token.amount,
    feeReserve: null,
    inputsTotal: null,
    quoteId: null,
    invoice: null,
    sourceMint: null,
    counter: null,
    locked: null,
    expiresAt: null,
    createdAt: UnixSeconds.make(createdAt),
    tokenText: token.tokenText,
    error: null,
  });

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

    const lockedRefOf = (draft: SendDraft): LockedSendRef | null =>
      draft.lockTo === undefined
        ? null
        : {
            mint: draft.mint,
            lockTo: draft.lockTo,
            amount: draft.amount,
            includeRecipientFee: draft.includeRecipientFee === true,
          };

    /** An earlier locked send, unless its token is already in the wallet. */
    const earlierUnbooked = (wallet: LoadedWallet, draft: SendDraft) =>
      Effect.gen(function* () {
        const ref = lockedRefOf(draft);
        if (ref === null) return null;
        const keysetId = yield* boundKeysetId(draft.mint, wallet);
        const earlier = yield* earlierLockedSend(kv, wallet, ref, keysetId);
        if (earlier._tag !== "Signed") return earlier;
        const [{ secret }] = earlier.proofs;
        const booked = (yield* operationStore.loadAll).some(
          ({ kind, tokenText }) =>
            kind === "send" &&
            tokenText !== null &&
            tokenProofSecrets(tokenText)?.has(secret) === true,
        );
        return booked ? null : earlier;
      });

    /** Hands over the token of an earlier locked send whose answer was lost. */
    const handOver = (
      draft: SendDraft,
      memo: string | null,
      proofs: ReadonlyArray<Proof>,
    ): Effect.Effect<SendReceipt, MintRejected> =>
      Effect.gen(function* () {
        const { mint } = draft;
        const encoded = encodeProofs({ mint, unit: sat, memo, proofs });
        if (encoded === null) return yield* malformedSwapProofs(mint);
        const transfer = yield* insertOperation(
          { operationStore, inspector },
          sendOperation(draft, encoded, yield* nowSeconds),
          "send-recovered",
        );
        yield* insertProofs(
          { proofStore, inspector },
          domainToNewProofs(proofs, mint, sat, "handedOut", transfer.id),
          "send-recovered",
        );
        return new SendReceipt({
          operationId: transfer.id,
          tokenText: encoded.tokenText,
          proofs,
          mint,
          unit: sat,
          amount: encoded.amount,
          lockTo: draft.lockTo ?? null,
          changeAmount: NonNegativeAmount.make(0),
          feePaid: NonNegativeAmount.make(0),
        });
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
        const earlier = yield* earlierUnbooked(wallet, draft);
        if (earlier?._tag === "Signed") {
          const amount = totalAmount(earlier.proofs);
          return new SendCost({
            maxTotal: Amount.make(amount),
            spendable: NonNegativeAmount.make(amount),
          });
        }
        const required =
          earlier?._tag === "Unsigned"
            ? earlier.amount
            : requiredFor(wallet, draft);
        return new SendCost({
          maxTotal: Amount.make(
            required + selectionInputFee(wallet, proofs, required),
          ),
          spendable: NonNegativeAmount.make(
            totalAmount(proofsWorthSpending(wallet, proofs)),
          ),
        });
      }).pipe(inspectOperation(inspector, "send.cost", { mint: draft.mint }));

    const sendFrom = (
      wallet: LoadedWallet,
      draft: SendDraft,
      lockedRef: LockedSendRef | null,
    ): Effect.Effect<SendReceipt, SendError> =>
      Effect.gen(function* () {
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
        const earlier = yield* earlierUnbooked(wallet, draft);
        if (earlier?._tag === "Signed") {
          return yield* handOver(draft, earlier.memo, earlier.proofs);
        }
        const required =
          earlier?._tag === "Unsigned"
            ? earlier.amount
            : requiredFor(wallet, draft);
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

        const lockedOutputs =
          lockedRef === null
            ? null
            : yield* storeLockedOutputs(
                kv,
                wallet,
                lockedRef,
                keysetId,
                required,
                draft.memo ?? null,
                earlier?._tag === "Unsigned" ? earlier.outputs : null,
              );

        const swapped = yield* swapProofsForAmount(
          { kv, proofStore, operationStore, inspector, wallet, scope },
          {
            proofs: offered.map(toDomainProof),
            available: offeredTotal,
            ...(lockedOutputs !== null
              ? {
                  // The outputs cover the recipient's fee already.
                  amount: Amount.make(required),
                  fixedSend: {
                    outputs: lockedOutputs,
                    alreadySigned: restoreOutputs(
                      wallet,
                      draft.mint,
                      lockedOutputs,
                    ).pipe(
                      Effect.map((signed) => signed.length > 0),
                      Effect.orElseSucceed(() => false),
                    ),
                  },
                }
              : {
                  amount: draft.amount,
                  ...(draft.includeRecipientFee === true
                    ? { includeFees: true }
                    : {}),
                }),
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
          sendOperation(
            draft,
            sendEncoded,
            yield* nowSeconds,
            keysetId,
            swapped.counterAfterSwap,
          ),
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
      });

    const send = (draft: SendDraft): Effect.Effect<SendReceipt, SendError> =>
      Effect.gen(function* () {
        const wallet = yield* instances.get(draft.mint, sat);
        if (draft.lockTo !== undefined && !supportsP2pk(wallet)) {
          return yield* new LockingUnsupported({ mint: draft.mint });
        }
        const lockedRef = lockedRefOf(draft);
        const sent = sendFrom(wallet, draft, lockedRef);
        return lockedRef === null
          ? yield* sent
          : yield* sent.pipe(
              // Booked, so the record has nothing left to recover.
              Effect.tap(() => forgetLockedSend(kv, lockedRef)),
              withLockedSendTurn(kv, lockedRef),
            );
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

    return {
      cost,
      send,
      /** Nearby face amounts whose v4 text fits after replacing an ordinary issued sat token. */
      replacementAmounts: (transfer: TokenTransfer, maxLength: number) =>
        Effect.gen(function* () {
          if (
            transfer.kind !== "send" ||
            transfer.status !== "issued" ||
            transfer.unit !== sat
          )
            return [];
          const wallet = yield* instances.get(transfer.mint, sat);
          const available = availableProofsAt(
            yield* proofStore.loadUnspent,
            transfer.mint,
            sat,
          );
          return replacementAmounts(
            wallet,
            transfer,
            available.map(toDomainProof),
            maxLength,
          );
        }),
    } as const;
  }),
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(WalletInstances.layer),
  );
}
