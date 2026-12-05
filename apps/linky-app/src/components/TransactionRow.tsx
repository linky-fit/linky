import {
  Avatar,
  ListRow,
  opacity,
  Pill,
  Row,
  Stack,
  Text,
} from "@linky-fit/ui";
import { readRecurringRunRef } from "@linky-fit/recurring-payment";
import React from "react";
import {
  historyAmountText,
  readLnurlSuccessMessage,
  type TransactionHistory,
} from "@linky-fit/linky-core/react/wallet/useTransactionHistory";
import type { TransactionItem } from "@linky-fit/linky-core/lib/transactionHistory";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";

interface TransactionRowProps {
  history: TransactionHistory;
  item: TransactionItem;
  /** Opens the transaction; a detail page heading itself passes none. */
  onPress?: (() => void) | undefined;
}

/** Whether the transaction did not go, or does not count, so its row fades. */
const isUnsuccessfulTransaction = (
  item: TransactionItem,
  requestStatus: ReturnType<TransactionHistory["getRequestStatus"]>,
): boolean =>
  requestStatus === "declined" ||
  item.status === "declined" ||
  item.status === "error" ||
  item.hiddenReason !== null ||
  item.isReturned;

/** Who the transaction was with, or a mark for how it moved without a contact. */
export function TransactionAvatar({
  history,
  item,
  size,
}: {
  history: TransactionHistory;
  item: TransactionItem;
  size?: "md" | "lg";
}): React.ReactElement {
  const contact = item.contactId
    ? history.contactsById.get(item.contactId)
    : null;
  return (
    <Avatar
      name={contact?.name || history.buildTitle(item)}
      uri={
        contact
          ? (contactPictureUrl(contact.npub, history.nostrPictureByNpub) ??
            undefined)
          : undefined
      }
      icon={
        contact ? undefined : item.category === "lightning" ? "Zap" : "Bean"
      }
      size={size}
    />
  );
}

/** A transaction in the payment history: who or what, when, its state and its amount. */
export function TransactionRow({
  history,
  item,
  onPress,
}: TransactionRowProps): React.ReactElement {
  const {
    buildProblemStatusPill,
    buildTitle,
    formatTimeText,
    getRequestStatus,
    recurringIntervalById,
    t,
  } = history;
  const title = buildTitle(item);
  const requestStatus = getRequestStatus(item);
  const problemStatusPill = buildProblemStatusPill(item, requestStatus);
  const lnurlMessage = readLnurlSuccessMessage(item);
  const recurringPaymentId =
    readRecurringRunRef(item.details)?.recurringPaymentId ?? null;

  return (
    <Stack
      testID="transaction-card"
      opacity={
        isUnsuccessfulTransaction(item, requestStatus) ? opacity.disabled : 1
      }
    >
      <ListRow
        leading={<TransactionAvatar history={history} item={item} />}
        title={title}
        description={
          <Stack gap="$xxs">
            {item.note && item.note !== title ? (
              <Text variant="caption" color="$colorSubtle" numberOfLines={2}>
                {item.note}
              </Text>
            ) : null}
            {lnurlMessage ? (
              <Text variant="caption" color="$colorSubtle" numberOfLines={2}>
                {lnurlMessage}
              </Text>
            ) : null}
            <Row gap="$sm" flexWrap="wrap">
              <Text variant="caption" color="$colorMuted">
                {formatTimeText(item.createdAtSec)}
              </Text>
              {recurringPaymentId ? (
                <Pill
                  size="sm"
                  tone="neutral"
                  label={
                    recurringIntervalById.get(recurringPaymentId) ??
                    t("recurringPaymentTitle")
                  }
                  testID="transaction-recurring-pill"
                />
              ) : null}
              {problemStatusPill ? (
                <Pill
                  size="sm"
                  label={problemStatusPill.label}
                  tone={problemStatusPill.tone}
                />
              ) : null}
            </Row>
          </Stack>
        }
        trailing={
          <Text
            variant="label"
            bold
            color={item.direction === "in" ? "$accentText" : "$colorStrong"}
            fontVariant={["tabular-nums"]}
          >
            {historyAmountText(history, item)}
          </Text>
        }
        chevron={false}
        onPress={onPress}
      />
    </Stack>
  );
}
