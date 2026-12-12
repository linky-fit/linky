import { Context, Effect, Layer, Schema as S } from "effect";
import * as D from "../domain";
import * as Core from "../internal/core";
import * as Spend from "../internal/spend";
import * as Mints from "../mint/Mints";
import { encodeCashuProofs, Proof } from "../token/codec";

export class SendDraft extends S.Class<SendDraft>("SendDraft")({
  mint: D.MintUrl,
  amount: D.Amount,
  memo: S.optional(S.NonEmptyString),
  produceAs: S.Literals(["issued", "pending"]),
  lockTo: S.optional(D.P2pkPubkey),
  includeRecipientFee: S.optional(S.Boolean),
}) {}
export class SendReceipt extends S.Class<SendReceipt>("SendReceipt")({
  operationId: D.OperationId,
  tokenText: D.TokenText,
  proofs: S.Array(Proof),
  mint: D.MintUrl,
  unit: D.CurrencyUnit,
  amount: D.Amount,
  lockTo: S.NullOr(D.P2pkPubkey),
  changeAmount: D.NonNegativeAmount,
  feePaid: D.NonNegativeAmount,
}) {}
export const SendError = S.Union([
  D.InsufficientFunds,
  D.AmountConsumedByFee,
  D.LockingUnsupported,
  D.MintUnreachable,
  D.MintRejected,
  D.CounterLockTimeout,
]);
export type SendError = typeof SendError.Type;
export interface PlanSendMintArgs {
  readonly balances: ReadonlyArray<{
    readonly mint: D.MintUrl;
    readonly amount: number;
  }>;
  readonly amount: number;
  readonly isPreferredMint?: (mint: D.MintUrl) => boolean;
}
/** Mints covering `amount`, non-preferred largest-first then preferred. */
export const rankSendMints = ({
  balances,
  amount,
  isPreferredMint = () => false,
}: PlanSendMintArgs): ReadonlyArray<D.MintUrl> =>
  !Number.isFinite(amount) || amount <= 0
    ? []
    : balances
        .filter((b) => b.amount >= amount)
        .sort((a, b) =>
          isPreferredMint(a.mint) !== isPreferredMint(b.mint)
            ? isPreferredMint(a.mint)
              ? 1
              : -1
            : b.amount - a.amount,
        )
        .map((b) => b.mint);
/** First mint of `rankSendMints`; null when no single mint covers `amount`. */
export const planSendMint = (args: PlanSendMintArgs): D.MintUrl | null =>
  rankSendMints(args)[0] ?? null;
const makeSend = Effect.gen(function* () {
  const deps = yield* Mints.walletDeps;
  const { kv, proofStore, instances, inspector } = deps;
  return {
    send: (d: SendDraft): Effect.Effect<SendReceipt, SendError> =>
      Effect.gen(function* () {
        const w = yield* instances.get(d.mint, Core.sat);
        if (d.lockTo !== undefined && !Mints.supportsP2pk(w))
          return yield* new D.LockingUnsupported({ mint: d.mint });
        const scope = yield* Mints.scopeOf(d.mint, w);
        const rFee = Mints.inputFeeForAmount(w, d.amount);
        if (d.includeRecipientFee !== true && d.amount <= rFee)
          return yield* new D.AmountConsumedByFee({
            mint: d.mint,
            amount: d.amount,
            fee: D.Amount.make(rFee),
          });
        const spendCtx = Spend.spendCtxOf(deps, w, d.mint, "send");
        const { spendable, available } =
          yield* Spend.selectSpendableProofs(spendCtx);
        const req = d.includeRecipientFee
          ? Mints.feeInclusiveTotal(w, d.amount)
          : d.amount;
        if (available < req)
          return yield* new D.InsufficientFunds({
            mint: d.mint,
            required: D.Amount.make(req),
            available: D.NonNegativeAmount.make(available),
          });
        const sw = yield* Spend.swapProofsForAmount(
          { kv, proofStore, inspector, wallet: w, scope },
          {
            amount: d.amount,
            proofs: spendable.map(Core.toDomainProof),
            available,
            ...(d.lockTo ? { lockSendTo: d.lockTo } : {}),
            ...(d.includeRecipientFee ? { includeFees: true } : {}),
          },
        );
        const enc = encodeCashuProofs({
          mint: d.mint,
          unit: Core.sat,
          memo: d.memo ?? null,
          proofs: sw.send,
        });
        if (!enc) return yield* Spend.malformedSwapProofs(d.mint);
        const tr = yield* Core.insertOperation(
          deps,
          Core.makeNewOperation({
            kind: "send",
            status: d.produceAs,
            mint: d.mint,
            unit: Core.sat,
            amount: enc.amount,
            createdAt: D.UnixSeconds.make(yield* Core.nowSeconds),
            tokenText: enc.tokenText,
          }),
          "send",
        );
        const handedOut = Core.toNewProofs(
          sw.send,
          d.mint,
          Core.sat,
          "handedOut",
          tr.id,
        );
        if (!handedOut) return yield* Spend.malformedSwapProofs(d.mint);
        const out = yield* Spend.settleSwap(
          spendCtx,
          spendable,
          sw,
          "send-change",
          [{ proofs: handedOut, reason: "send" }],
        );
        const feePaid = out ? available - enc.amount - out.keepAmount : -1;
        if (!out || feePaid < 0)
          return yield* Spend.malformedSwapProofs(d.mint);
        return new SendReceipt({
          operationId: tr.id,
          tokenText: enc.tokenText,
          proofs: enc.proofs,
          mint: d.mint,
          unit: Core.sat,
          amount: enc.amount,
          lockTo: d.lockTo ?? null,
          changeAmount: D.NonNegativeAmount.make(out.keepAmount),
          feePaid: D.NonNegativeAmount.make(feePaid),
        });
      }).pipe(
        Core.inspectOperationWith(
          inspector,
          "send.send",
          {
            mint: d.mint,
            amount: d.amount,
            produceAs: d.produceAs,
            lockTo: d.lockTo ?? null,
          },
          Core.redactReceipt,
        ),
      ),
  } as const;
});
/** Sends Cashu tokens by swapping exact-amount proofs with deterministic outputs. */
export class Send extends Context.Service<Send>()("linkshu/Send", {
  make: makeSend,
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(Mints.WalletInstances.layer),
  );
}
