import { Schema } from "effect";
import {
  Amount,
  CurrencyUnit,
  EnvelopeKey,
  KeysetId,
  MintUrl,
  NonNegativeAmount,
  OperationId,
  QuoteId,
} from "./primitives";

/**
 * Every failure the package reports is a `Schema.TaggedError`: serializable
 * by design so callers can persist it (operations carry their last failure),
 * branch on `_tag`, and render it without string matching.
 *
 * The split between `MintUnreachable` (transient: network, timeout, 5xx —
 * retry later, never mark state) and `MintRejected` (definitive protocol
 * rejection) is the package's error-classification rule; internals map raw
 * cashu-ts/mint failures onto it and the raw error never crosses the
 * boundary.
 */

/** No token found in the given text, or the token could not be decoded. */
export class TokenParseFailed extends Schema.TaggedError<TokenParseFailed>()(
  "TokenParseFailed",
  {
    reason: Schema.Literals([
      "empty",
      "no-token-found",
      "undecodable",
      "no-proofs",
      "multiple-mints",
    ]),
    detail: Schema.NullOr(Schema.String),
  },
) {}

/**
 * Dedup: this token is already in the wallet — a transfer with the same text
 * exists (`operationId`), or its proofs are already stored (`operationId`
 * null: the funds are in the inventory, no transfer names the text).
 */
export class TokenAlreadyKnown extends Schema.TaggedError<TokenAlreadyKnown>()(
  "TokenAlreadyKnown",
  {
    operationId: Schema.NullOr(OperationId),
  },
) {}

/** The mint definitively reported the proofs as spent (NUT-07 / code 11001). */
export class TokenAlreadySpent extends Schema.TaggedError<TokenAlreadySpent>()(
  "TokenAlreadySpent",
  {
    mint: MintUrl,
  },
) {}

/** Transient failure talking to the mint; retrying later may succeed. */
export class MintUnreachable extends Schema.TaggedError<MintUnreachable>()(
  "MintUnreachable",
  {
    mint: MintUrl,
    detail: Schema.NullOr(Schema.String),
  },
) {}

/**
 * A fresh receive could not reach the token's mint before recording anything:
 * the text is kept under the `deferredReceive` operation `operationId`, which
 * `Receive.resumeDeferred` receives once the mint answers. Deferred, not
 * failed.
 */
export class ReceiveDeferred extends Schema.TaggedError<ReceiveDeferred>()(
  "ReceiveDeferred",
  {
    mint: MintUrl,
    operationId: OperationId,
    amount: Amount,
  },
) {}

/**
 * Definitive protocol rejection by the mint (NUT error code when known).
 * `keysetOwner` names the mint a listed keyset belongs to when the mint was
 * refused for presenting it; such a mint never becomes usable.
 */
export class MintRejected extends Schema.TaggedError<MintRejected>()(
  "MintRejected",
  {
    mint: MintUrl,
    code: Schema.NullOr(Schema.Int),
    detail: Schema.String,
    keysetOwner: Schema.optional(MintUrl),
  },
) {}

export class InsufficientFunds extends Schema.TaggedError<InsufficientFunds>()(
  "InsufficientFunds",
  {
    mint: MintUrl,
    required: Amount,
    available: NonNegativeAmount,
  },
) {}

/**
 * The cashu input fee (NUT-02) the mint charges to swap the proofs is at
 * least their value, so a swap would leave nothing to sign. Receive and send
 * fail before the swap or any inventory changes; whoever redeems a sent
 * token pays that fee. Loading the wallet may fetch mint metadata first.
 */
export class AmountConsumedByFee extends Schema.TaggedError<AmountConsumedByFee>()(
  "AmountConsumedByFee",
  {
    mint: MintUrl,
    amount: Amount,
    /** What the swap costs; the amount has to exceed it. */
    fee: Amount,
  },
) {}

/**
 * The token's proofs are locked (NUT-11 P2PK) and the receive was given no
 * key, or one they are not locked to. Nothing was written; receive the text
 * again with a key `pubkeys` names.
 */
export class TokenLocked extends Schema.TaggedError<TokenLocked>()(
  "TokenLocked",
  {
    mint: MintUrl,
    /** Compressed pubkeys any of whose keys could sign for the proofs. */
    pubkeys: Schema.Array(Schema.String),
  },
) {}

/** A send asked to lock its proofs at a mint that does not advertise NUT-11. */
export class LockingUnsupported extends Schema.TaggedError<LockingUnsupported>()(
  "LockingUnsupported",
  {
    mint: MintUrl,
  },
) {}

export class QuoteExpired extends Schema.TaggedError<QuoteExpired>()(
  "QuoteExpired",
  {
    quoteId: QuoteId,
    mint: MintUrl,
  },
) {}

/** The mint accepted the melt but the Lightning payment did not settle. */
export class PaymentFailed extends Schema.TaggedError<PaymentFailed>()(
  "PaymentFailed",
  {
    mint: MintUrl,
    quoteId: QuoteId,
    detail: Schema.NullOr(Schema.String),
  },
) {}

/**
 * A melt held to `maxTotal` priced its inputs above it and sent nothing: no
 * proof moved and the invoice was not paid.
 */
export class MaxTotalExceeded extends Schema.TaggedError<MaxTotalExceeded>()(
  "MaxTotalExceeded",
  {
    mint: MintUrl,
    /** What the melt would take from the balance. */
    total: Amount,
    maxTotal: Amount,
  },
) {}

/**
 * The melt request was sent and is not settled: the mint gave no final answer,
 * or it paid and the change is not restored yet. The inputs stay `held` by
 * the melt operation `operationId`, which `Melt.resumePending` settles.
 */
export class PaymentPending extends Schema.TaggedError<PaymentPending>()(
  "PaymentPending",
  {
    mint: MintUrl,
    quoteId: QuoteId,
    operationId: OperationId,
    amount: Amount,
  },
) {}

/**
 * The mint already issued this quote's proofs and no counter slot known here
 * holds unspent ones: another device of this wallet minted it and has not
 * synced yet, or another wallet did. Nothing to mint or reclaim here.
 */
export class QuoteAlreadyIssued extends Schema.TaggedError<QuoteAlreadyIssued>()(
  "QuoteAlreadyIssued",
  {
    quoteId: QuoteId,
    mint: MintUrl,
  },
) {}

/**
 * Another call in this runtime (a topup's watcher or another `adopt`) is
 * working on this quote, so `adopt` left it to that call without asking the
 * mint; the outcome arrives there.
 */
export class QuoteInProgress extends Schema.TaggedError<QuoteInProgress>()(
  "QuoteInProgress",
  {
    quoteId: QuoteId,
    mint: MintUrl,
  },
) {}

/**
 * A cross-context lease could not be acquired in time; another tab/process
 * holds it. `keysetId` names the deterministic counter the lease protects,
 * or is null for the lease over the mint's receives.
 */
export class CounterLockTimeout extends Schema.TaggedError<CounterLockTimeout>()(
  "CounterLockTimeout",
  {
    mint: MintUrl,
    unit: CurrencyUnit,
    keysetId: Schema.NullOr(KeysetId),
  },
) {}

/**
 * Unspent proofs or pending deferred receives still name the mint; it cannot
 * be forgotten. At least one of the counts is positive.
 */
export class MintInUse extends Schema.TaggedError<MintInUse>()("MintInUse", {
  mint: MintUrl,
  proofCount: Schema.Natural,
  deferredReceiveCount: Schema.Natural,
}) {}

/**
 * Another context on this device holds the envelope's lease (it is opening,
 * melting or releasing it) and did not finish in time. Transient.
 */
export class EnvelopeBusy extends Schema.TaggedError<EnvelopeBusy>()(
  "EnvelopeBusy",
  {
    mint: MintUrl,
    key: EnvelopeKey,
  },
) {}

/**
 * No envelope with that key is open on this device: never opened here, or
 * its proofs are already handed out, being melted, spent or released.
 */
export class EnvelopeNotFound extends Schema.TaggedError<EnvelopeNotFound>()(
  "EnvelopeNotFound",
  {
    mint: MintUrl,
    key: EnvelopeKey,
  },
) {}

export class OperationNotFound extends Schema.TaggedError<OperationNotFound>()(
  "OperationNotFound",
  {
    operationId: OperationId,
  },
) {}
