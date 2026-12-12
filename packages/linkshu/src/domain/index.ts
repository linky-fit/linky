import { getPubKeyFromPrivKey, pointFromHex } from "@cashu/cashu-ts";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { bech32 } from "@scure/base";
import { Option, Schema as S } from "effect";

const NonEmpty = S.Trimmed.check(S.isNonEmpty());
const isHttpUrl = (v: string) => {
  try {
    const u = new URL(v);
    return (
      (u.protocol === "http:" || u.protocol === "https:") &&
      u.hostname.length > 0
    );
  } catch {
    return false;
  }
};
/** Normalized mint URL without a trailing slash; produce via `parseMintUrl`. */
export const MintUrl = NonEmpty.pipe(
  S.check(
    S.makeFilter(isHttpUrl, {
      description: "an http:// or https:// url with a host",
    }),
    S.makeFilter((v: string) => !v.endsWith("/"), {
      description: "a normalized mint url without a trailing slash",
    }),
  ),
  S.brand("MintUrl"),
);
export type MintUrl = typeof MintUrl.Type;
export const CurrencyUnit = NonEmpty.pipe(S.brand("CurrencyUnit"));
export type CurrencyUnit = typeof CurrencyUnit.Type;
export const KeysetId = S.String.pipe(
  S.check(S.isPattern(/^(?:[0-9a-f]{2})+$/i)),
  S.brand("KeysetId"),
);
export type KeysetId = typeof KeysetId.Type;
export const TokenText = NonEmpty.pipe(
  S.check(S.isStartingWith("cashu")),
  S.brand("TokenText"),
);
export type TokenText = typeof TokenText.Type;
export const Bolt11Invoice = NonEmpty.pipe(
  S.check(
    S.makeFilter((v: string) => v.toLowerCase().startsWith("ln"), {
      description: "a bolt11 lightning invoice",
    }),
  ),
  S.brand("Bolt11Invoice"),
);
export type Bolt11Invoice = typeof Bolt11Invoice.Type;
export const Amount = S.Int.pipe(
  S.check(S.isGreaterThan(0)),
  S.brand("Amount"),
);
export type Amount = typeof Amount.Type;
export const NonNegativeAmount = S.Natural.pipe(S.brand("NonNegativeAmount"));
export type NonNegativeAmount = typeof NonNegativeAmount.Type;
export const QuoteId = NonEmpty.pipe(S.brand("QuoteId"));
export type QuoteId = typeof QuoteId.Type;
export const ProofId = NonEmpty.pipe(S.brand("ProofId"));
export type ProofId = typeof ProofId.Type;
export const OperationId = NonEmpty.pipe(S.brand("OperationId"));
export type OperationId = typeof OperationId.Type;
export const EnvelopeKey = NonEmpty.pipe(S.brand("EnvelopeKey"));
export type EnvelopeKey = typeof EnvelopeKey.Type;
export const DeterministicCounter = S.Natural.pipe(
  S.brand("DeterministicCounter"),
);
export type DeterministicCounter = typeof DeterministicCounter.Type;
export const UnixSeconds = S.Int.pipe(
  S.check(S.isGreaterThan(0)),
  S.brand("UnixSeconds"),
);
export type UnixSeconds = typeof UnixSeconds.Type;
export const Bip39Seed = S.Uint8Array.pipe(
  S.check(
    S.makeFilter((b: Uint8Array) => b.length === 64, {
      description: "a 64-byte bip39 seed",
    }),
  ),
  S.brand("Bip39Seed"),
);
export type Bip39Seed = typeof Bip39Seed.Type;
const decMint = S.decodeUnknownOption(MintUrl);
/** Normalizes (trim, strip trailing slashes) and validates a mint URL. */
export const parseMintUrl = (v: string) =>
  Option.getOrNull(decMint(v.trim().replace(/\/+$/, "")));
const isCurvePt = (hex: string) => {
  try {
    pointFromHex(hex);
    return true;
  } catch {
    return false;
  }
};
/** Compressed secp256k1 pubkey (02/03 + 64 hex) validated on the curve. */
export const P2pkPubkey = S.String.pipe(
  S.check(
    S.isPattern(/^0[23][0-9a-f]{64}$/),
    S.makeFilter(isCurvePt, { description: "a point on secp256k1" }),
  ),
  S.brand("P2pkPubkey"),
);
export type P2pkPubkey = typeof P2pkPubkey.Type;
/** Hex secp256k1 secret that signs for P2PK-locked proofs; never persisted. */
export const P2pkUnlockingKey = S.String.pipe(
  S.check(S.isPattern(/^[0-9a-f]{64}$/)),
  S.brand("P2pkUnlockingKey"),
);
export type P2pkUnlockingKey = typeof P2pkUnlockingKey.Type;
const decPk = S.decodeUnknownOption(P2pkPubkey);
/** Parses compressed hex, x-only hex, or `npub` into a compressed secp256k1 pubkey. */
export const parseP2pkPubkey = (raw: string): P2pkPubkey | null => {
  const v = raw
    .trim()
    .toLowerCase()
    .replace(/^nostr:/, "");
  let hex: string | null = v;
  if (v.startsWith("npub1")) {
    const d = bech32.decodeUnsafe(v, 90);
    const b = d?.prefix === "npub" ? bech32.fromWordsUnsafe(d.words) : null;
    hex = b instanceof Uint8Array && b.length === 32 ? bytesToHex(b) : null;
  }
  return hex === null
    ? null
    : Option.getOrNull(decPk(/^[0-9a-f]{64}$/.test(hex) ? `02${hex}` : hex));
};
/** The compressed pubkey proofs locked to `key` name. */
export const p2pkPubkeyOf = (key: P2pkUnlockingKey) =>
  P2pkPubkey.make(bytesToHex(getPubKeyFromPrivKey(hexToBytes(key))));
export class TokenParseFailed extends S.TaggedError<TokenParseFailed>()(
  "TokenParseFailed",
  {
    reason: S.Literals([
      "empty",
      "no-token-found",
      "undecodable",
      "no-proofs",
      "multiple-mints",
    ]),
    detail: S.NullOr(S.String),
  },
) {}
export class TokenAlreadyKnown extends S.TaggedError<TokenAlreadyKnown>()(
  "TokenAlreadyKnown",
  { operationId: S.NullOr(OperationId), receivedAmount: S.optionalKey(Amount) },
) {}
export class TokenAlreadySpent extends S.TaggedError<TokenAlreadySpent>()(
  "TokenAlreadySpent",
  { mint: MintUrl },
) {}
/** Transient mint failure; retrying later may succeed. */
export class MintUnreachable extends S.TaggedError<MintUnreachable>()(
  "MintUnreachable",
  { mint: MintUrl, detail: S.NullOr(S.String) },
) {}
/** Fresh receive deferred under a `deferredReceive` operation until the mint answers. */
export class ReceiveDeferred extends S.TaggedError<ReceiveDeferred>()(
  "ReceiveDeferred",
  { mint: MintUrl, operationId: OperationId, amount: Amount },
) {}
/** Definitive protocol rejection by the mint. */
export class MintRejected extends S.TaggedError<MintRejected>()(
  "MintRejected",
  {
    mint: MintUrl,
    code: S.NullOr(S.Int),
    detail: S.String,
    keysetOwner: S.optional(MintUrl),
  },
) {}
export class InsufficientFunds extends S.TaggedError<InsufficientFunds>()(
  "InsufficientFunds",
  { mint: MintUrl, required: Amount, available: NonNegativeAmount },
) {}
export class AmountConsumedByFee extends S.TaggedError<AmountConsumedByFee>()(
  "AmountConsumedByFee",
  { mint: MintUrl, amount: Amount, fee: Amount },
) {}
export class TokenLocked extends S.TaggedError<TokenLocked>()("TokenLocked", {
  mint: MintUrl,
  pubkeys: S.Array(S.String),
}) {}
export class LockingUnsupported extends S.TaggedError<LockingUnsupported>()(
  "LockingUnsupported",
  { mint: MintUrl },
) {}
export class QuoteExpired extends S.TaggedError<QuoteExpired>()(
  "QuoteExpired",
  { quoteId: QuoteId, mint: MintUrl },
) {}
export class PaymentFailed extends S.TaggedError<PaymentFailed>()(
  "PaymentFailed",
  { mint: MintUrl, quoteId: QuoteId, detail: S.NullOr(S.String) },
) {}
export class MaxTotalExceeded extends S.TaggedError<MaxTotalExceeded>()(
  "MaxTotalExceeded",
  { mint: MintUrl, total: Amount, maxTotal: Amount },
) {}
export class PaymentPending extends S.TaggedError<PaymentPending>()(
  "PaymentPending",
  {
    mint: MintUrl,
    quoteId: QuoteId,
    operationId: OperationId,
    amount: Amount,
  },
) {}
export class QuoteAlreadyIssued extends S.TaggedError<QuoteAlreadyIssued>()(
  "QuoteAlreadyIssued",
  { quoteId: QuoteId, mint: MintUrl },
) {}
export class QuoteInProgress extends S.TaggedError<QuoteInProgress>()(
  "QuoteInProgress",
  { quoteId: QuoteId, mint: MintUrl },
) {}
export class CounterLockTimeout extends S.TaggedError<CounterLockTimeout>()(
  "CounterLockTimeout",
  { mint: MintUrl, unit: CurrencyUnit, keysetId: S.NullOr(KeysetId) },
) {}
export class MintInUse extends S.TaggedError<MintInUse>()("MintInUse", {
  mint: MintUrl,
  proofCount: S.Natural,
  deferredReceiveCount: S.Natural,
}) {}
export class EnvelopeBusy extends S.TaggedError<EnvelopeBusy>()(
  "EnvelopeBusy",
  { mint: MintUrl, key: EnvelopeKey },
) {}
export class EnvelopeNotFound extends S.TaggedError<EnvelopeNotFound>()(
  "EnvelopeNotFound",
  { mint: MintUrl, key: EnvelopeKey },
) {}
export class OperationNotFound extends S.TaggedError<OperationNotFound>()(
  "OperationNotFound",
  { operationId: OperationId },
) {}
