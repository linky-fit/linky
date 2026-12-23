import { Context, Effect, Schema } from "effect";
import {
  Amount,
  Bolt11Invoice,
  CurrencyUnit,
  KeysetId,
  MintUrl,
  NonNegativeAmount,
  OperationId,
  QuoteId,
  TokenText,
  UnixSeconds,
} from "../domain/primitives";

/**
 * Every durable link between inputs and outputs. Quote kinds (`melt`,
 * `topup`, `autoswap`) are what a resumer finishes after a crash; transfer
 * kinds (`send`, `receive`) remember token text for dedup and for taking a
 * handed-out token back; a `deferredReceive` keeps the text of a token whose
 * mint could not be reached until `Receive.resumeDeferred` receives it; an
 * `envelope` holds the proofs a caller's key reserved, its text naming them.
 * Inputs are never stored on the operation: they are the proof rows whose
 * `operationId` points here.
 */
export const OperationKind = Schema.Literals([
  "melt",
  "topup",
  "autoswap",
  "send",
  "receive",
  "deferredReceive",
  "envelope",
]);
export type OperationKind = typeof OperationKind.Type;

/**
 * - quote kinds: `pending` → `paid` | `unpaid` | `failed` (melt), `done` |
 *   `failed` (topup, autoswap)
 * - `send`: `issued` | `pending` | `externalized` → `done` (claimed or
 *   delivered) | `returned` (taken back into the wallet)
 * - `receive`: `pending` → `done` | `failed`
 * - `deferredReceive`: `pending` → `done` (received, here or on another
 *   device, handed to its `receive`, or discarded) | `failed` (spent,
 *   eaten by the mint's fee or undecodable, see `error`)
 * - `envelope`: `pending` (proofs `held`) → `issued` (token handed out) →
 *   `done` (spent at the mint) | `returned` (released into the wallet)
 */
export const OperationStatus = Schema.Literals([
  "pending",
  "paid",
  "unpaid",
  "done",
  "failed",
  "issued",
  "externalized",
  "returned",
]);
export type OperationStatus = typeof OperationStatus.Type;

const operationFields = {
  kind: OperationKind,
  status: OperationStatus,
  /** The target mint for `autoswap`. */
  mint: MintUrl,
  unit: CurrencyUnit,
  /**
   * Quote kinds and transfers: the keyset the deterministic outputs derive
   * from; `envelope`: the keyset its proofs were signed on.
   */
  keysetId: Schema.NullOr(KeysetId),
  amount: Amount,
  /** `melt` only. */
  feeReserve: Schema.NullOr(NonNegativeAmount),
  /** Input fee of the swap funding the melt. */
  swapFee: Schema.optional(NonNegativeAmount),
  /**
   * The paid melt's Lightning and input fees after change; what the mint kept
   * of a received token's `amount`.
   */
  feePaid: Schema.optional(NonNegativeAmount),
  /** `melt` only: sum of the held inputs. */
  inputsTotal: Schema.NullOr(Amount),
  quoteId: Schema.NullOr(QuoteId),
  invoice: Schema.NullOr(Bolt11Invoice),
  /** `topup` only: the draft's `description`, so any device can name the payment. */
  note: Schema.optional(Schema.String),
  /** `autoswap` only: where the funds were melted out of. */
  sourceMint: Schema.NullOr(MintUrl),
  /** The receive that prompted this autoswap or its melt, when known. */
  sourceOperationId: Schema.optional(OperationId),
  /**
   * Quote kinds: first deterministic output slot of the latest attempt
   * (mint outputs, or NUT-08 blanks); transfers: of the latest swap that
   * received their token. Synced, so any device re-derives the same blinded
   * outputs on resume.
   */
  counter: Schema.NullOr(Schema.Natural),
  /** Next counter after a send or envelope funding swap, including fresh change. */
  counterAfterSwap: Schema.optionalKey(Schema.Natural),
  /** `topup`: NUT-20 locked quote, minting needs the owner's key. */
  locked: Schema.NullOr(Schema.Boolean),
  /** Mint-stated quote expiry. */
  expiresAt: Schema.NullOr(UnixSeconds),
  /** Event time, set by the package; distinct from storage timestamps. */
  createdAt: UnixSeconds,
  /**
   * Transfer kinds and `deferredReceive`: the original text, kept for dedup,
   * `returnToWallet` and the deferred retry; `envelope`: its proofs; a
   * `melt` paying from an envelope: that envelope's text.
   */
  tokenText: Schema.NullOr(TokenText),
  /** Serialized tagged error of the last failure. */
  error: Schema.NullOr(Schema.String),
};

export class StoredOperation extends Schema.Class<StoredOperation>(
  "StoredOperation",
)({
  id: OperationId,
  ...operationFields,
  /** `receive` only: when it succeeded. A `done` receive without it may have been discarded. */
  receivedAt: Schema.optionalKey(UnixSeconds),
  /** The user's text on the payment, kept by the app's store; linkshu never sets it. */
  label: Schema.optional(Schema.String),
}) {}

export class NewOperation extends Schema.Class<NewOperation>("NewOperation")(
  operationFields,
) {}

export interface OperationPatch {
  /** Sync stores keep this marker across attempts. Only a successful receive sets it. */
  readonly receivedAt?: UnixSeconds;
  readonly feePaid?: NonNegativeAmount;
  readonly status?: OperationStatus;
  readonly keysetId?: KeysetId;
  readonly counter?: number;
  readonly error?: string | null;
}

/**
 * The natural key an operation id derives from: a quote operation is
 * identified by kind, mint, and quote id, any other by its kind and token
 * text. A `deferredReceive` therefore never shares a row with the `receive`
 * of the same text, nor a melt with the envelope it pays from.
 * Adapters hash it into their own id format (`deriveStoreId` for stores
 * without one).
 */
export const operationKeyOf = (
  operation: Pick<NewOperation, "kind" | "mint" | "quoteId" | "tokenText">,
): string =>
  operation.quoteId === null && operation.tokenText !== null
    ? [operation.kind, operation.tokenText].join("|")
    : [operation.kind, operation.mint, operation.quoteId ?? ""].join("|");

export interface OperationStoreService {
  /**
   * Persists the operation and assigns its id, which MUST be a pure
   * function of `operationKeyOf(operation)`. Inserting an existing key is an
   * upsert onto that row (every field replaced).
   */
  readonly insert: (operation: NewOperation) => Effect.Effect<StoredOperation>;
  /** Applies the present fields; unknown id: no-op. */
  readonly update: (
    id: OperationId,
    patch: OperationPatch,
  ) => Effect.Effect<void>;
  readonly loadAll: Effect.Effect<ReadonlyArray<StoredOperation>>;
}

export class OperationStore extends Context.Service<
  OperationStore,
  OperationStoreService
>()("linkshu/OperationStore") {}
