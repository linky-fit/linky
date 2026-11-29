import { Schema } from "effect";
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
  QuoteId,
} from "../domain/primitives";

export class AutoswapDraft extends Schema.Class<AutoswapDraft>("AutoswapDraft")(
  {
    sourceMint: MintUrl,
    targetMint: MintUrl,
    /**
     * What the target mint issues. The source pays it plus the Lightning fee
     * reserve and its cashu input fee. Omitted: sweep the whole balance.
     */
    amount: Schema.optional(Amount),
    /**
     * The most the move may take from the source, input fees included, such
     * as the estimate's `totalFromSource`. A sweep sizes from at most this
     * much; an attempt priced above it fails with `InsufficientFunds` before
     * its operation is written, and the melt is held to it as its `maxTotal`:
     * a melt that would take more sends nothing, closes the operation and
     * fails with `MaxTotalExceeded`.
     * Omitted: no limit beyond the balance.
     */
    maxFromSource: Schema.optional(Amount),
  },
) {}

/**
 * What moving `amount` costs at most; nothing was paid for it. A sweep's
 * `amount` is the largest whose `totalFromSource` fits the balance: one sat
 * more does not.
 */
export class AutoswapEstimate extends Schema.Class<AutoswapEstimate>(
  "AutoswapEstimate",
)({
  sourceMint: MintUrl,
  targetMint: MintUrl,
  /** What the target mint would issue. */
  amount: Amount,
  /** Lightning fee reserve the source mint quoted for the invoice. */
  lightningFeeReserve: NonNegativeAmount,
  /**
   * Cashu input fees on top of the invoice and the reserve: the melt
   * inputs' own fee plus the funding swap's over every proof its selection
   * can pick for them.
   */
  inputFee: NonNegativeAmount,
  /**
   * `amount + lightningFeeReserve + inputFee`, the most paying the invoice
   * can take from the source.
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
  feePaid: NonNegativeAmount,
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
