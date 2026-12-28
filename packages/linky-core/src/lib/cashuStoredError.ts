/**
 * Linkshu persists failures on token rows as serialized tagged errors
 * (`{"_tag":"TokenAlreadySpent",...}`); legacy rows carry plain text. These
 * helpers classify both shapes and describe an error in English for the log;
 * `walletError` picks what the user reads.
 */

const readStringField = (error: object, key: string): string | null => {
  const value: unknown = Reflect.get(error, key);
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
};

const withDetail = (base: string, detail: string | null): string =>
  detail === null ? base : `${base}: ${detail}`;

const readAmountField = (error: object, key: string): number | null => {
  const value: unknown = Reflect.get(error, key);
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};

/**
 * The `need X, have Y` suffix keeps the amount-degrade retry ladder
 * (`getPaymentAmountShortage`) able to size the next attempt exactly.
 */
const describeInsufficientFunds = (error: object): string => {
  const required = readAmountField(error, "required");
  const available = readAmountField(error, "available");
  // Input fees are not in `required`, so it can read as covered.
  return required !== null && available !== null && required > available
    ? `Insufficient funds (need ${required}, have ${available})`
    : "Insufficient funds";
};

/** `fee` is the floor the amount has to exceed for the mint to sign anything. */
const describeAmountConsumedByFee = (error: object): string => {
  const amount = readAmountField(error, "amount");
  const fee = readAmountField(error, "fee");
  return amount !== null && fee !== null
    ? `Amount too small to cover the mint fee (amount ${amount}, fee ${fee})`
    : "Amount too small to cover the mint fee";
};

/** Human text for a live or parsed tagged cashu error; null for unknown shapes. */
export const describeTaggedCashuError = (error: unknown): string | null => {
  if (typeof error !== "object" || error === null) return null;
  const tag = readStringField(error, "_tag");
  if (tag === null) return null;
  const detail = readStringField(error, "detail");
  switch (tag) {
    case "TokenParseFailed":
      return withDetail("Invalid token", detail);
    case "TokenAlreadySpent":
      return "Token already spent";
    case "TokenLocked":
      return "Token is locked to another key";
    case "MintUnreachable":
      return withDetail("Mint unreachable", detail);
    case "ReceiveDeferred":
      return "Mint unreachable, the token is kept for a retry";
    case "MintRejected":
      return withDetail("Mint rejected the token", detail);
    case "CounterLockTimeout":
      return "Wallet is busy in another window, try again";
    case "InsufficientFunds":
      return describeInsufficientFunds(error);
    case "AmountConsumedByFee":
      return describeAmountConsumedByFee(error);
    case "PaymentFailed":
      return withDetail("Lightning payment failed", detail);
    case "PaymentPending":
      return "Lightning payment pending at the mint";
    case "MaxTotalExceeded":
      return "The payment now costs more than confirmed; nothing was sent";
    case "QuoteExpired":
      return "The quote expired, try again";
    case "QuoteAlreadyIssued":
      return "Another wallet already minted this quote";
    case "TokenAlreadyKnown":
      return "Token is already in the wallet";
    case "OperationNotFound":
      return "Token not found";
    case "MintInUse":
      return "Mint still holds tokens";
    case "InvalidTransferTransition":
      return "Token state does not allow this";
    case "LegacyError":
      return detail;
    default:
      return null;
  }
};

/** The tagged error a stored `cashuToken.error` holds; null for the plain text of legacy rows. */
export const parseTaggedErrorJson = (text: string): object | null => {
  if (!text.startsWith("{")) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" &&
      parsed !== null &&
      typeof Reflect.get(parsed, "_tag") === "string"
      ? parsed
      : null;
  } catch {
    return null;
  }
};

const parseStoredError = (stored: unknown): object | null =>
  typeof stored === "string" ? parseTaggedErrorJson(stored.trim()) : null;

const storedErrorTag = (stored: unknown): unknown => {
  const tagged = parseStoredError(stored);
  return tagged === null ? null : Reflect.get(tagged, "_tag");
};

/** True for an error tag saying the mint was not reached or the wallet was busy, so trying again may succeed. */
export const isTransientCashuErrorTag = (tag: unknown): boolean =>
  tag === "MintUnreachable" || tag === "CounterLockTimeout";

export const isStoredCashuErrorTransient = (stored: unknown): boolean =>
  isTransientCashuErrorTag(storedErrorTag(stored));

/**
 * True for a stored `MintRejected` that need not be the mint's verdict on the
 * token: releases before 26.12.6 recorded a proxy's 429 and a broken-off
 * answer without a NUT code, and a keyset rotated out meanwhile as 12001 or 12002.
 */
export const isStoredRejectionWithoutVerdict = (stored: unknown): boolean => {
  const error = parseStoredError(stored);
  if (error === null || Reflect.get(error, "_tag") !== "MintRejected")
    return false;
  if (typeof Reflect.get(error, "keysetOwner") === "string") return false;
  const code: unknown = Reflect.get(error, "code");
  return code === null || code === 12001 || code === 12002;
};
