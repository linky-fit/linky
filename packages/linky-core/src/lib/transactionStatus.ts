import type { I18nKey } from "../i18n/index";
import type { Tone } from "../react/wallet/useTransactionHistory";
import type { TransactionRequestStatus } from "./paymentRequestStatus";
import type { TransactionItem } from "./transactionHistory";

/** Where a transaction stands, in words for the user. */
export interface TransactionStanding {
  readonly label: I18nKey;
  readonly tone: Tone;
  /** What a pending or failed payment means for the money. */
  readonly hint: I18nKey | null;
  readonly isCompleted: boolean;
}

const standing = (
  label: I18nKey,
  tone: Tone,
  hint: I18nKey | null = null,
): TransactionStanding => ({ label, tone, hint, isCompleted: false });

const pendingHint = (
  item: Pick<TransactionItem, "category" | "direction">,
  requestStatus: TransactionRequestStatus,
): I18nKey | null => {
  if (requestStatus === "pending") return "transactionPendingRequestHint";
  if (item.direction === "in") return null;
  return item.category === "lightning"
    ? "transactionPendingLightningHint"
    : "transactionPendingDeliveryHint";
};

export const transactionStanding = (
  item: Pick<
    TransactionItem,
    | "category"
    | "direction"
    | "hiddenReason"
    | "isReturned"
    | "pendingLabel"
    | "status"
  >,
  requestStatus: TransactionRequestStatus,
): TransactionStanding => {
  if (item.hiddenReason === "duplicate")
    return standing("transactionDuplicate", "neutral");
  if (item.isReturned) return standing("transactionReturned", "neutral");
  if (
    requestStatus === "pending" ||
    item.status === "pending" ||
    item.pendingLabel === "pending"
  )
    return standing(
      "transactionPending",
      "warning",
      pendingHint(item, requestStatus),
    );
  if (requestStatus === "declined")
    return standing("paymentRequestStatusDeclined", "neutral");
  if (item.status === "error" || item.status === "declined")
    return standing(
      "transactionFailed",
      "danger",
      item.direction === "out" ? "transactionFailedHint" : null,
    );
  return {
    ...standing(
      requestStatus === "paid"
        ? "paymentRequestStatusPaid"
        : "transactionCompleted",
      "accent",
    ),
    isCompleted: true,
  };
};
