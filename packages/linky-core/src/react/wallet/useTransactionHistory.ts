import { getLightningInvoicePreview } from "@linky-fit/linkshu";
import type { ContactId } from "@linky-fit/linksync";
import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { readRecurringRunRef } from "@linky-fit/recurring-payment";
import React from "react";
import type { I18nKey, Translate } from "../../i18n/index";
import {
  formatClockTime,
  formatDateTime,
  formatInteger,
} from "../../utils/formatting";
import { asNonEmptyString } from "../../utils/validation";
import {
  withOnchainTransfers,
  type HistoryEntry,
} from "../../lib/onchainTransferHistory";
import { describeRecurringInterval } from "../../lib/recurringPaymentDisplay";
import {
  isPaymentRequestTransaction,
  readIssuedTokenFromDetails,
  readIssuedTokenReferenceId,
  readJsonRecord,
  readPaidTo,
  readRequestIdFromDetails,
  receiptSwapFee,
  receiptSwaps,
  readStringArrayFromJson,
  requestMintsFromDetails,
  transactionTitleKey,
  type TransactionItem,
} from "../../lib/transactionHistory";
import { transactionStanding } from "../../lib/transactionStatus";
import {
  receivedSatForRequest,
  transactionRequestStatus,
  type TransactionRequestStatus,
} from "../../lib/paymentRequestStatus";
import { calculateTransactionHistoryFee } from "../../lib/transactionHistoryFee";
import {
  allTransactionsAtom,
  declinedRequestIdsAtom,
  historyContactsByIdAtom,
  receivedSatByRequestIdAtom,
  tokenByReferenceIdAtom,
  transactionsByIdAtom,
  walletOperationsAtom,
} from "../../state/wallet/history";
import { useNostrPictureByNpub } from "../contacts/useProfileCache";
import { useDisplayAmounts, useTranslation } from "../shell";
import { useOnchainTransfers } from "./useOnchainTransfers";
import { useRecurringPaymentOrders } from "./useRecurringPaymentOrders";

export interface ContactSummary {
  id: ContactId;
  lnAddress: string | null;
  name: string | null;
  npub: string | null;
}

export interface TransactionDetailValue {
  copyValue?: string;
  value: string;
}

export interface TransactionDetailEntry {
  label: string;
  values: TransactionDetailValue[];
  /** Shown in full on lines of its own, for a value to read and not only to copy. */
  wide?: boolean;
}

/** A status pill's tone, one of the tones `@linky-fit/ui` components take. */
export type Tone = "neutral" | "accent" | "warning" | "danger" | "info";

export interface TransactionStatusPill {
  readonly label: string;
  readonly tone: Tone;
  /** What a pending or failed payment means for the money. */
  readonly hint: string | null;
  readonly isCompleted: boolean;
}

export interface TransactionDetails {
  /** What a person asks about the payment, most telling first. */
  readonly facts: readonly TransactionDetailEntry[];
  /** Long values for support and for proving the payment. */
  readonly technical: readonly TransactionDetailEntry[];
}

const formatCompactLongString = (value: string): string => {
  if (value.length <= 20) return value;
  return `${value.slice(0, 8)}...${value.slice(-6)}`;
};

/** What the paid LNURL service said, with its link when it gave one. */
export const readLnurlSuccessMessage = (
  item: TransactionItem,
): string | null => {
  const details = readJsonRecord(item.details);
  if (!details) return null;
  const message = asNonEmptyString(details.lnurlSuccessMessage);
  if (message) return message;
  const url = asNonEmptyString(details.lnurlSuccessUrl);
  if (!url) return null;
  const description = asNonEmptyString(details.lnurlSuccessUrlDescription);
  return description ? `${description} ${url}` : url;
};

export interface TransactionHistory {
  /** The history as listed, newest first, hidden transactions included only when shown. */
  readonly entries: readonly HistoryEntry[];
  /** Every transaction by id, the hidden ones too, so a detail page finds its own. */
  readonly transactionsById: ReadonlyMap<string, TransactionItem>;
  readonly contactsById: ReadonlyMap<string, ContactSummary>;
  readonly nostrPictureByNpub: Readonly<Record<string, string | null>>;
  /** Interval label of each live recurring payment, e.g. "monthly"; a deleted one has none. */
  readonly recurringIntervalById: ReadonlyMap<string, string>;
  readonly buildTitle: (item: TransactionItem) => string;
  readonly formatAmountText: (
    amount: number | null,
    unit: string | null,
  ) => string;
  /** The time of day only: rows sit under their day's heading. */
  readonly formatTimeText: (createdAtSec: number) => string;
  readonly getRequestStatus: (
    item: TransactionItem,
  ) => TransactionRequestStatus;
  readonly buildStatus: (item: TransactionItem) => TransactionStatusPill;
  readonly buildDetails: (item: TransactionItem) => TransactionDetails;
  readonly t: Translate;
}

/** The payment history with everything its list and its detail pages read and write about a transaction. */
export const useTransactionHistory = (): TransactionHistory => {
  const { lang, t } = useTranslation();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const nostrPictureByNpub = useNostrPictureByNpub();

  const recurringOrders = useRecurringPaymentOrders();
  const recurringIntervalById = React.useMemo(
    () =>
      new Map(
        recurringOrders.map((order) => [
          order.id,
          describeRecurringInterval(order.schedule.interval, t),
        ]),
      ),
    [recurringOrders, t],
  );

  const tokenByReferenceId = useAtomValue(tokenByReferenceIdAtom);
  const contactsById = useAtomValue(historyContactsByIdAtom);
  const allTransactions = useAtomValue(allTransactionsAtom);
  const operations = useAtomValue(walletOperationsAtom);
  const receivedByRequestId = useAtomValue(receivedSatByRequestIdAtom);
  const transactionsById = useAtomValue(transactionsByIdAtom);
  const onchainTransfers = useOnchainTransfers();
  const entries = React.useMemo(
    () =>
      withOnchainTransfers(
        allTransactions.filter((item) => item.hiddenReason === null),
        onchainTransfers,
      ),
    [allTransactions, onchainTransfers],
  );
  const declinedRequestIds = useAtomValue(declinedRequestIdsAtom);

  const buildTitle = React.useCallback(
    (item: TransactionItem): string => {
      if (isPaymentRequestTransaction(item)) return t("requestPaymentLabel");

      const contact = item.contactId ? contactsById.get(item.contactId) : null;
      if (contact) {
        return (
          contact.name ||
          contact.lnAddress ||
          (item.direction === "in"
            ? t("transactionReceivedFromContact")
            : t("transactionSentToContact"))
        );
      }
      const { lightningAddress, host } = readPaidTo(item);
      return lightningAddress ?? host ?? t(transactionTitleKey(item));
    },
    [contactsById, t],
  );

  const formatTimeText = React.useCallback(
    (createdAtSec: number): string => formatClockTime(createdAtSec, lang),
    [lang],
  );

  const formatAmountText = React.useCallback(
    (amount: number | null, unit: string | null): string => {
      if (amount === null) return "";
      if (unit && unit !== "sat") {
        return `${formatInteger(amount, lang)} ${unit}`;
      }
      return formatDisplayedAmountText(amount);
    },
    [formatDisplayedAmountText, lang],
  );

  const getRequestStatus = React.useCallback(
    (item: TransactionItem): TransactionRequestStatus =>
      transactionRequestStatus(item, receivedByRequestId, declinedRequestIds),
    [declinedRequestIds, receivedByRequestId],
  );

  const buildStatus = React.useCallback(
    (item: TransactionItem): TransactionStatusPill => {
      const { hint, label, ...standing } = transactionStanding(
        item,
        getRequestStatus(item),
      );
      return { ...standing, label: t(label), hint: hint && t(hint) };
    },
    [getRequestStatus, t],
  );

  const buildDetails = React.useCallback(
    (item: TransactionItem): TransactionDetails => {
      const details = readJsonRecord(item.details);
      const legacyUsedTokens = readStringArrayFromJson(
        details?.usedInputTokens,
      );
      const usedTokens = Array.from(
        new Set([
          ...legacyUsedTokens,
          ...readStringArrayFromJson(details?.usedTokenIds).flatMap((id) => {
            const token = tokenByReferenceId.get(id);
            return token ? [token] : [];
          }),
        ]),
      );
      const legacyGainedTokens = [
        asNonEmptyString(details?.gainedToken),
        asNonEmptyString(details?.acceptedToken),
      ].filter((value): value is string => value !== null);
      const gainedTokens = Array.from(
        new Set([
          ...legacyGainedTokens,
          ...readStringArrayFromJson(details?.gainedTokenIds).flatMap((id) => {
            const token = tokenByReferenceId.get(id);
            return token ? [token] : [];
          }),
        ]),
      );
      const fee =
        item.direction === "out"
          ? calculateTransactionHistoryFee({
              amount: item.amount,
              fallbackFee: item.fee,
              gainedTokens,
              usedTokens,
            })
          : null;
      const text = (label: I18nKey, value: string | null) =>
        value ? [{ label: t(label), values: [{ value }] }] : [];
      const copyable = (label: I18nKey, ...values: (string | null)[]) => {
        const shown = values.flatMap((value) =>
          value
            ? [{ copyValue: value, value: formatCompactLongString(value) }]
            : [],
        );
        return shown.length > 0 ? [{ label: t(label), values: shown }] : [];
      };
      const amount = (label: I18nKey, value: number | null, unit = item.unit) =>
        text(label, formatAmountText(value, unit));

      const lightningInvoice = asNonEmptyString(details?.lightningInvoice);
      const { lightningAddress, host } = readPaidTo(item);
      const requestId = readRequestIdFromDetails(item.details);
      const requestMints = isPaymentRequestTransaction(item)
        ? requestMintsFromDetails(item.details)
        : [];
      const mints = requestMints.length > 0 ? requestMints : [item.mint];
      const receivedSoFar =
        requestId !== null && getRequestStatus(item) === "pending"
          ? receivedSatForRequest(
              receivedByRequestId,
              PaymentRequestId.make(requestId),
              requestMints,
            )
          : 0;
      const recurringRun = readRecurringRunRef(item.details);
      const issuedToken =
        readIssuedTokenFromDetails(item.details) ??
        tokenByReferenceId.get(
          readIssuedTokenReferenceId(item.details) ?? "",
        ) ??
        null;
      const lnurlSuccessUrl = asNonEmptyString(details?.lnurlSuccessUrl);
      const lnurlSuccessUrlDescription = asNonEmptyString(
        details?.lnurlSuccessUrlDescription,
      );

      return {
        facts: [
          // Rows written before notes were stored only have the invoice to
          // read it from.
          ...text(
            "paymentNoteLabel",
            item.note === null && lightningInvoice
              ? (getLightningInvoicePreview(lightningInvoice)?.description ??
                  null)
              : null,
          ),
          ...(lightningAddress
            ? [
                {
                  label: t("lightningAddress"),
                  wide: true,
                  values: [
                    { copyValue: lightningAddress, value: lightningAddress },
                  ],
                },
              ]
            : []),
          ...text("transactionDetailPaidTo", host),
          ...(item.category === "lightning" && item.direction === "in"
            ? text(
                "transactionDetailReceivedVia",
                t(
                  item.method === "lightning_address"
                    ? "transactionDetailYourLightningAddress"
                    : "transactionDetailLightningInvoice",
                ),
              )
            : []),
          ...text(
            "transactionDetailScheduledFor",
            recurringRun && formatDateTime(recurringRun.dueAtSec * 1000, lang),
          ),
          ...(receivedSoFar > 0
            ? amount("transactionDetailReceivedSoFar", receivedSoFar)
            : []),
          ...amount("paymentsHistoryFee", fee),
          ...(fee && item.amount !== null
            ? amount("transactionDetailTotal", item.amount + fee)
            : []),
          ...text(
            "transactionDetailLnurlSuccessMessage",
            asNonEmptyString(details?.lnurlSuccessMessage),
          ),
          ...(lnurlSuccessUrl
            ? [
                {
                  label: t("transactionDetailLnurlSuccessUrl"),
                  wide: true,
                  values: [
                    {
                      value: lnurlSuccessUrlDescription
                        ? `${lnurlSuccessUrlDescription} ${lnurlSuccessUrl}`
                        : lnurlSuccessUrl,
                      copyValue: lnurlSuccessUrl,
                    },
                  ],
                },
              ]
            : []),
          ...mints.flatMap((mint) => text("transactionDetailMint", mint)),
          ...receiptSwaps(item, operations).flatMap((swap) =>
            swap.status === "pending"
              ? text("transactionSwapPending", swap.mint)
              : [
                  ...text("transactionSwappedTo", swap.mint),
                  ...amount("transactionSwapAmount", swap.amount, swap.unit),
                  ...amount(
                    "transactionSwapFee",
                    receiptSwapFee(swap, operations),
                    swap.unit,
                  ),
                ],
          ),
          ...text("transactionDetailError", item.error),
        ],
        technical: [
          ...copyable("transactionDetailLightningInvoice", lightningInvoice),
          ...copyable(
            "transactionDetailLightningPreimage",
            asNonEmptyString(details?.lightningPreimage),
          ),
          ...copyable(
            "transactionDetailMintQuote",
            asNonEmptyString(details?.meltQuoteId),
          ),
          ...copyable("transactionDetailRequestId", requestId),
          ...copyable(
            "cashuHandoffIssued",
            issuedToken !== null && usedTokens.includes(issuedToken)
              ? null
              : issuedToken,
          ),
          ...copyable("transactionDetailUsedToken", ...usedTokens),
          ...copyable("transactionDetailGainedToken", ...gainedTokens),
        ],
      };
    },
    [
      formatAmountText,
      getRequestStatus,
      lang,
      operations,
      receivedByRequestId,
      t,
      tokenByReferenceId,
    ],
  );

  return {
    entries,
    transactionsById,
    contactsById,
    nostrPictureByNpub,
    recurringIntervalById,
    buildTitle,
    formatAmountText,
    formatTimeText,
    getRequestStatus,
    buildStatus,
    buildDetails,
    t,
  };
};

/** The amount with its direction's sign, e.g. "− ~25 Kč"; the space keeps the sign apart from "~". */
export const signedAmountText = (
  history: Pick<TransactionHistory, "formatAmountText">,
  item: Pick<TransactionItem, "amount" | "direction" | "unit">,
): string =>
  item.amount === null
    ? ""
    : `${item.direction === "in" ? "+" : "−"} ${history.formatAmountText(item.amount, item.unit)}`;

/** The amount as the history list shows it: only a payment out carries its sign. */
export const historyAmountText = (
  history: Pick<TransactionHistory, "formatAmountText">,
  item: Pick<TransactionItem, "amount" | "direction" | "unit">,
): string =>
  item.direction === "in"
    ? history.formatAmountText(item.amount, item.unit)
    : signedAmountText(history, item);
