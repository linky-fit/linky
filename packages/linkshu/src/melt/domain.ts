import { Effect, Schema } from "effect";
import {
  CounterLockTimeout,
  InsufficientFunds,
  MaxTotalExceeded,
  MintRejected,
  MintUnreachable,
  PaymentFailed,
  PaymentPending,
  QuoteExpired,
} from "../domain/errors";
import {
  Amount,
  Bolt11Invoice,
  MintUrl,
  NonNegativeAmount,
  OperationId,
  PaymentPreimage,
  ProofId,
  QuoteId,
  UnixSeconds,
} from "../domain/primitives";

export class MeltDraft extends Schema.Class<MeltDraft>("MeltDraft")({
  mint: MintUrl,
  invoice: Bolt11Invoice,
  quoteId: Schema.optional(QuoteId),
  /** Restrict funding to these proofs, even if other proofs at the mint would cover it. */
  sourceProofIds: Schema.optional(Schema.Array(ProofId)),
  /** Tags replacement proofs only when funding is restricted to that receipt. */
  sourceOperationId: Schema.optional(OperationId),
  /**
   * The amount to pay an invoice that names none (NUT-23 amountless);
   * never given for an invoice with its own amount.
   */
  amount: Schema.optional(Amount),
  /**
   * The most the melt may take from the balance, such as the
   * `MeltCost.maxTotal` the user confirmed. A melt that would cost more fails
   * with `MaxTotalExceeded` before any proof moves.
   */
  maxTotal: Schema.optional(Amount),
}) {}

/** A priced melt offer — what a confirmation UI shows before paying. */
export class MeltQuote extends Schema.Class<MeltQuote>("MeltQuote")({
  quoteId: QuoteId,
  mint: MintUrl,
  amount: Amount,
  feeReserve: NonNegativeAmount,
  expiresAt: Schema.NullOr(UnixSeconds),
}) {}

export class MeltReceipt extends Schema.Class<MeltReceipt>("MeltReceipt")({
  mint: MintUrl,
  quoteId: QuoteId,
  paidAmount: Amount,
  feeReserve: NonNegativeAmount,
  /** Lightning fee plus the melt inputs’ fee after change; may be 0 even when `feeReserve` > 0. */
  feePaid: NonNegativeAmount,
  /** NUT-08 change returned to the wallet as fresh `available` proofs. */
  changeAmount: NonNegativeAmount,
  /**
   * Cashu input fee of the swap that cut the melt inputs out of the balance,
   * on top of `feePaid`. Defaults to zero on older records without it.
   */
  swapFee: NonNegativeAmount.pipe(
    Schema.withDecodingDefaultType(Effect.succeed(NonNegativeAmount.make(0))),
    Schema.withConstructorDefault(Effect.succeed(NonNegativeAmount.make(0))),
  ),
  /** Proof of the payment, null when the mint named none. Never log it. */
  preimage: Schema.NullOr(PaymentPreimage).pipe(
    Schema.withDecodingDefaultType(Effect.succeed(null)),
    Schema.withConstructorDefault(Effect.succeed(null)),
  ),
}) {}

/**
 * The most paying `quote` can take from the balance: the invoice, the
 * Lightning fee reserve, and the cashu input fees of the swap that funds the
 * melt (counted over every available proof it could pick) and of the melt
 * inputs. Pass `maxTotal` to `melt` so the payment never costs more.
 */
export class MeltCost extends Schema.Class<MeltCost>("MeltCost")({
  quote: MeltQuote,
  /** Cashu input fees on top of the invoice and the fee reserve. */
  inputFee: NonNegativeAmount,
  maxTotal: Amount,
  /**
   * What the balance at the mint can put towards the payment: its proofs worth
   * more than their own input fee. Below `maxTotal`, the payment may fail.
   */
  spendable: NonNegativeAmount,
}) {}

/** What `resumePending` did with one persisted melt record. */
export class MeltResumeResult extends Schema.Class<MeltResumeResult>(
  "MeltResumeResult",
)({
  quoteId: QuoteId,
  mint: MintUrl,
  /** The `melt` operation holding the inputs. */
  operationId: OperationId,
  amount: Amount,
  /**
   * `paid` — settled, change persisted, record closed; `unpaid` — inputs
   * back in balance, record closed; `pending` — the payment may still be in
   * flight (mint PENDING, a young record's UNPAID, or paid by another
   * context right now), record kept; `unresolved` — no usable mint answer,
   * record kept for the next pass.
   */
  status: Schema.Literals(["paid", "unpaid", "pending", "unresolved"]),
  /** Set only for `paid`. */
  receipt: Schema.NullOr(MeltReceipt),
}) {}

export const MeltError = Schema.Union([
  InsufficientFunds,
  MaxTotalExceeded,
  MintUnreachable,
  MintRejected,
  PaymentFailed,
  PaymentPending,
  QuoteExpired,
  CounterLockTimeout,
]);
export type MeltError = typeof MeltError.Type;
