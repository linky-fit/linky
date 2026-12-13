const str = (o: object, k: string): string | null => {
  const v: unknown = Reflect.get(o, k);
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
};
const num = (o: object, k: string): number | null => {
  const v: unknown = Reflect.get(o, k);
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};
const FIXED: Record<string, string> = {
  TokenAlreadySpent: "Token already spent",
  TokenLocked: "Token is locked to another key",
  ReceiveDeferred: "Mint unreachable, the token is kept for a retry",
  CounterLockTimeout: "Wallet is busy in another window, try again",
  PaymentPending: "Lightning payment pending at the mint",
  MaxTotalExceeded:
    "The payment now costs more than confirmed; nothing was sent",
  QuoteExpired: "The quote expired, try again",
  QuoteAlreadyIssued: "Another wallet already minted this quote",
  TokenAlreadyKnown: "Token is already in the wallet",
  OperationNotFound: "Token not found",
  MintInUse: "Mint still holds tokens",
  InvalidTransferTransition: "Token state does not allow this",
};
const DET: Record<string, string> = {
  TokenParseFailed: "Invalid token",
  MintUnreachable: "Mint unreachable",
  MintRejected: "Mint rejected the token",
  PaymentFailed: "Lightning payment failed",
};
export const describeTaggedCashuError = (e: unknown): string | null => {
  if (typeof e !== "object" || e === null) return null;
  const tag = str(e, "_tag");
  if (!tag) return null;
  if (tag in FIXED) return FIXED[tag];
  if (tag in DET) {
    const d = str(e, "detail");
    return d === null ? DET[tag] : `${DET[tag]}: ${d}`;
  }
  if (tag === "LegacyError") return str(e, "detail");
  if (tag === "InsufficientFunds") {
    const r = num(e, "required");
    const a = num(e, "available");
    return r !== null && a !== null
      ? `Insufficient funds (need ${r}, have ${a})`
      : "Insufficient funds";
  }
  if (tag === "AmountConsumedByFee") {
    const a = num(e, "amount");
    const f = num(e, "fee");
    return a !== null && f !== null
      ? `Amount too small to cover the mint fee (amount ${a}, fee ${f})`
      : "Amount too small to cover the mint fee";
  }
  return null;
};
const parseTagged = (t: string): object | null => {
  if (!t.startsWith("{")) return null;
  try {
    const p: unknown = JSON.parse(t);
    return typeof p === "object" &&
      p &&
      typeof Reflect.get(p, "_tag") === "string"
      ? p
      : null;
  } catch {
    return null;
  }
};
export const formatStoredCashuError = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (!t) return null;
  const tag = parseTagged(t);
  return (tag ? describeTaggedCashuError(tag) : null) ?? t;
};
export const isTransientCashuErrorTag = (tag: unknown): boolean =>
  tag === "MintUnreachable" || tag === "CounterLockTimeout";
export const isStoredCashuErrorTransient = (v: unknown): boolean => {
  const t = typeof v === "string" ? parseTagged(v.trim()) : null;
  return isTransientCashuErrorTag(t ? Reflect.get(t, "_tag") : null);
};
