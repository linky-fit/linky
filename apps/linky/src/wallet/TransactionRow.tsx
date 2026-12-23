import { readRecurringRunRef } from "@linky-fit/recurring-payment";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import type { TransactionItem } from "@linky-fit/linky-core/lib/transactionHistory";
import {
  historyAmountText,
  readLnurlSuccessMessage,
  type TransactionHistory,
} from "@linky-fit/linky-core/react/wallet/useTransactionHistory";
import {
  Avatar,
  ListRow,
  opacity,
  Pill,
  Row,
  Stack,
  Text,
} from "@linky-fit/ui";
import { memo, useCallback } from "react";
import { PaymentLabelText } from "./PaymentLabel";

/** Whether the transaction did not go, or does not count, so its row fades. */
const isUnsuccessful = (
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
  readonly history: TransactionHistory;
  readonly item: TransactionItem;
  readonly size?: "md" | "lg";
}) {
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
      tone={contact ? undefined : "info"}
      size={size}
    />
  );
}

/** A transaction in the payment history: who or what, when, its state and its amount. */
export const TransactionRow = memo(function TransactionRow({
  history,
  item,
  onSelect,
}: {
  readonly history: TransactionHistory;
  readonly item: TransactionItem;
  readonly onSelect: (id: string) => void;
}) {
  const handlePress = useCallback(() => onSelect(item.id), [item.id, onSelect]);
  const title = history.buildTitle(item);
  const requestStatus = history.getRequestStatus(item);
  const status = history.buildStatus(item);
  const lnurlMessage = readLnurlSuccessMessage(item);
  const recurringPaymentId =
    readRecurringRunRef(item.details)?.recurringPaymentId ?? null;
  return (
    <Stack
      testID="transaction-card"
      opacity={isUnsuccessful(item, requestStatus) ? opacity.disabled : 1}
    >
      <ListRow
        leading={<TransactionAvatar history={history} item={item} />}
        title={title}
        description={
          <Stack gap="$xxs">
            <PaymentLabelText label={item.label} />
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
                {history.formatTimeText(item.createdAtSec)}
              </Text>
              {recurringPaymentId ? (
                <Pill
                  size="sm"
                  tone="neutral"
                  label={
                    history.recurringIntervalById.get(recurringPaymentId) ??
                    history.t("recurringPaymentTitle")
                  }
                  testID="transaction-recurring-pill"
                />
              ) : null}
              {status.isCompleted ? null : (
                <Pill size="sm" label={status.label} tone={status.tone} />
              )}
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
        onPress={handlePress}
      />
    </Stack>
  );
});
