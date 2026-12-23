import { Effect, Schema } from "effect";
import {
  CounterLockTimeout,
  InsufficientFunds,
  MaxTotalExceeded,
  MintRejected,
  MintUnreachable,
  PaymentFailed,
  PaymentPending,
} from "../domain/errors";
import {
  Amount,
  MintUrl,
  NonNegativeAmount,
  OperationId,
  ProofId,
  QuoteId,
} from "../domain/primitives";

export class AutoswapDraft extends Schema.Class<AutoswapDraft>("AutoswapDraft")(
  {
    sourceMint: MintUrl,
    targetMint: MintUrl,
    /** Originating receive for history. Only sourceProofIds restrict funding. */
    sourceOperationId: Schema.optional(OperationId),
    /** Restrict funding to these proofs, even if other proofs at the mint would cover it. */
    sourceProofIds: Schema.optional(Schema.Array(ProofId)),
    /**
     * What the target mint issues. The source pays it plus the Lightning fee
     * reserve and its cashu input fee. Omitted: sweep the whole balance.
     */
    amount: Schema.optional(Amount),
    /**
     * The most the move may take from the source, input fees included, such
     * as an exact estimate's `totalFromSource`. Opts the move into the exact
     * rules: the funding swap's input fee is counted as an exact estimate
     * counts it, a sweep sizes from at most this much, an attempt priced
     * above it fails with `InsufficientFunds` before its operation is
     * written, and the melt is held to it as its `maxTotal`: a melt that
     * would take more sends nothing, closes the operation and fails with
     * `MaxTotalExceeded`.
     * Omitted: no limit beyond the balance, and the default rules.
     */
    maxFromSource: Schema.optional(Amount),
  },
) {}

/** How `Autoswap.estimate` prices a move. */
export interface AutoswapEstimateOptions {
  /**
   * Count every input fee the move can pay, so `totalFromSource` is the most
   * a `claim` held to it as `maxFromSource` takes, and price a sweep by a
   * bounded search for an amount whose total fits the balance, the largest
   * such amount only when the total grows with the amount. Omitted: the default
   * estimate, whose `inputFee` is an allowance over the source's proofs.
   */
  readonly exact?: boolean;
}

/** What moving `amount` costs; nothing was paid for it. */
export class AutoswapEstimate extends Schema.Class<AutoswapEstimate>(
  "AutoswapEstimate",
)({
  sourceMint: MintUrl,
  targetMint: MintUrl,
  /**
   * What the target mint would issue. A default sweep prices its first
   * attempt, the balance less `inputFee`; an exact sweep an amount whose
   * `totalFromSource` fits the balance, found by a bounded search, which is
   * the largest that fits only when the total grows with the amount.
   */
  amount: Amount,
  /** Lightning fee reserve the source mint quoted for the invoice. */
  lightningFeeReserve: NonNegativeAmount,
  /**
   * Cashu input fees on top of the invoice and the reserve. By default the
   * input-fee allowance over the source's available proofs; exact, the melt
   * inputs' own fee plus the funding swap's over every proof its selection
   * can pick for them.
   */
  inputFee: NonNegativeAmount,
  /**
   * `amount + lightningFeeReserve + inputFee`. Exact, the most paying the
   * invoice can take from the source.
   */
  totalFromSource: Amount,
}) {}

export class AutoswapReceipt extends Schema.Class<AutoswapReceipt>(
  "AutoswapReceipt",
)({
  sourceMint: MintUrl,
  targetMint: MintUrl,
  /** Amount that arrived at the target mint, stored as `available`. */
  movedAmount: Amount,
  /** What the melt lost beyond the invoice: its Lightning fee and input fee. */
  feePaid: NonNegativeAmount,
  /** The melt's funding swap fee, on top of `feePaid`. */
  swapFee: NonNegativeAmount.pipe(
    Schema.withDecodingDefaultType(Effect.succeed(NonNegativeAmount.make(0))),
    Schema.withConstructorDefault(Effect.succeed(NonNegativeAmount.make(0))),
  ),
  /** The `autoswap` operation, now `done`. */
  operationId: OperationId,
}) {}

export class AutoswapClaimResult extends Schema.Class<AutoswapClaimResult>(
  "AutoswapClaimResult",
)({
  quoteId: QuoteId,
  targetMint: MintUrl,
  /**
   * `claimed` — proofs minted and persisted; `not-claimable-yet` — quote
   * unpaid, kept for the next pass; `dropped` — deterministic recovery
   * exhausted, claim closed to avoid retrying forever.
   */
  status: Schema.Literals(["claimed", "not-claimable-yet", "dropped"]),
  operationId: OperationId,
  amount: Schema.NullOr(Amount),
}) {}

export const AutoswapError = Schema.Union([
  InsufficientFunds,
  MaxTotalExceeded,
  MintUnreachable,
  MintRejected,
  PaymentFailed,
  PaymentPending,
  CounterLockTimeout,
]);
export type AutoswapError = typeof AutoswapError.Type;

export const AutoswapEstimateError = Schema.Union([
  InsufficientFunds,
  MintUnreachable,
  MintRejected,
]);
export type AutoswapEstimateError = typeof AutoswapEstimateError.Type;
