import { Predicate } from "effect";
import type { I18nKey } from "../i18n/index";
import { reportAppLog } from "../inspector/appLog";
import { LocalizedError } from "../utils/localizedError";
import {
  isTransientCashuErrorTag,
  parseTaggedErrorJson,
} from "./cashuStoredError";

/**
 * Linkshu failures whose tag alone says what happened. `MintRejected` is not
 * one: linkshu also raises it for an answer it could not read, so only its
 * NUT error code tells what the mint refused.
 */
const TAG_COPY: ReadonlyMap<unknown, I18nKey> = new Map<unknown, I18nKey>([
  ["AmountConsumedByFee", "amountBelowMintFee"],
  ["CounterLockTimeout", "walletBusy"],
  ["InsufficientFunds", "mintBalanceTooLow"],
  ["InvalidTransferTransition", "cashuTokenChanged"],
  ["MaxTotalExceeded", "payCostIncreased"],
  ["MintUnreachable", "mintNotResponding"],
  ["OperationNotFound", "cashuTokenChanged"],
  ["PaymentPending", "mintMoveStillPending"],
  ["QuoteExpired", "payQuoteExpired"],
  ["ReceiveDeferred", "cashuReceiveDeferred"],
  ["TokenAlreadyKnown", "cashuExists"],
  ["TokenAlreadySpent", "cashuAlreadySpent"],
  ["TokenLocked", "cashuTokenLocked"],
  ["TokenParseFailed", "cashuTokenUnreadable"],
]);

const MINT_CODE_COPY: ReadonlyMap<unknown, I18nKey> = new Map<unknown, I18nKey>(
  [
    [11006, "mintAmountLimit"],
    [20006, "invoiceAlreadyPaid"],
  ],
);

const copyOf = (error: unknown, fallback: I18nKey): I18nKey => {
  if (!Predicate.hasProperty(error, "_tag")) return fallback;
  return (
    (error._tag === "MintRejected" && Predicate.hasProperty(error, "code")
      ? MINT_CODE_COPY.get(error.code)
      : TAG_COPY.get(error._tag)) ?? fallback
  );
};

/**
 * A wallet failure as the user reads it; `fallback` says what did not happen
 * when the failure itself does not explain why. A thrown error is logged, as
 * linkshu's own rows hold only the tagged ones; by name alone, since its
 * message can repeat a payment service's answer with a note or a callback key.
 */
export const walletError = (
  error: unknown,
  fallback: I18nKey,
): LocalizedError => {
  const localized = new LocalizedError(copyOf(error, fallback), error);
  if (!Predicate.hasProperty(error, "_tag"))
    reportAppLog({
      tag: "wallet.operationFailed",
      summary: "A wallet operation failed outside the mint protocol",
      payload: {
        error: error instanceof Error ? error.name : typeof error,
        shown: localized.key,
      },
    });
  return localized;
};

/** A failed move between mints. The mint can stop answering after the source paid, so that is no reason to just try again. */
export const mintMoveError = (error: unknown): LocalizedError =>
  Predicate.hasProperty(error, "_tag") && isTransientCashuErrorTag(error._tag)
    ? new LocalizedError("mintMoveFailed", error)
    : walletError(error, "mintMoveFailed");

/** The copy for a stored `cashuToken.error`; null while the row has none. */
export const storedWalletErrorKey = (
  stored: string | null,
  fallback: I18nKey,
): I18nKey | null => {
  const text = stored?.trim();
  return text ? copyOf(parseTaggedErrorJson(text), fallback) : null;
};
