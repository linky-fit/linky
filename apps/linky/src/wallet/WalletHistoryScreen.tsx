import { TransactionId } from "@linky-fit/linksync";
import type { HistoryEntry } from "@linky-fit/linky-core/lib/onchainTransferHistory";
import { describeRecurringInterval } from "@linky-fit/linky-core/lib/recurringPaymentDisplay";
import type { TransactionItem } from "@linky-fit/linky-core/lib/transactionHistory";
import { useContactSummaries } from "@linky-fit/linky-core/react/contacts/useContactSummaries";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  recurringRecipientLabel,
  useRecurringPaymentOrders,
} from "@linky-fit/linky-core/react/wallet/useRecurringPaymentOrders";
import { useTransactionHistory } from "@linky-fit/linky-core/react/wallet/useTransactionHistory";
import { formatChatDayLabel } from "@linky-fit/linky-core/utils/formatting";
import {
  Avatar,
  Button,
  ListRow,
  Pill,
  Row,
  Section,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useMemo, useState } from "react";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate } from "../navigation/navigate";
import { TransactionRow } from "./TransactionRow";

const PAGE_SIZE = 50;

/** Runs of transactions from the same calendar day, newest first like the transactions. */
const groupByDay = (items: ReadonlyArray<TransactionItem>) => {
  const days: { key: string; atMs: number; items: TransactionItem[] }[] = [];
  for (const item of items) {
    const atMs = item.createdAtSec * 1000;
    const key = new Date(atMs).toDateString();
    const last = days.at(-1);
    if (last?.key === key) last.items.push(item);
    else days.push({ key, atMs, items: [item] });
  }
  return days;
};

const isTransaction = (
  entry: HistoryEntry,
): entry is Extract<HistoryEntry, { kind: "transaction" }> =>
  entry.kind === "transaction";

function SectionHeading({ title }: { readonly title: string }) {
  return (
    <Row alignItems="center" minHeight="$controlSm">
      <Text variant="title" bold color="$colorStrong" role="heading" flex={1}>
        {title}
      </Text>
    </Row>
  );
}

/** The recurring payments, each opening its own screen, and the way to add one. */
function RecurringPayments() {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const orders = useRecurringPaymentOrders();
  const contacts = useContactSummaries();
  const addLabel = t("recurringPaymentNewTitle");
  return (
    <Stack gap="$sm">
      <SectionHeading title={t("recurringPaymentsTitle")} />
      <Section grouped>
        {orders.map((order) => (
          <ListRow
            key={order.id}
            testID="recurring-order-card"
            title={recurringRecipientLabel(order, contacts)}
            trailing={
              <Pill
                size="sm"
                tone="neutral"
                label={describeRecurringInterval(order.schedule.interval, t)}
              />
            }
            chevron={false}
            onPress={() => push({ kind: "recurringPayment", id: order.id })}
          />
        ))}
        <ListRow
          leading={<Avatar name={addLabel} icon="Plus" tone="accent" />}
          title={
            <Text bold color="$accentText">
              {addLabel}
            </Text>
          }
          description={
            orders.length === 0 ? t("recurringEmptyHint") : undefined
          }
          accessibilityLabel={addLabel}
          chevron={false}
          testID="recurring-add-button"
          onPress={() => push({ kind: "recurringPaymentNew" })}
        />
      </Section>
    </Stack>
  );
}

/** The transactions by day, fifty more per press. */
function Transactions() {
  const history = useTransactionHistory();
  const { lang, t } = useTranslation();
  const { push } = useNavigate();
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  // On-chain transfers join the history with the on-chain stage.
  const items = useMemo(
    () => history.entries.filter(isTransaction).map(({ item }) => item),
    [history.entries],
  );
  const days = useMemo(
    () => groupByDay(items.slice(0, visibleCount)),
    [items, visibleCount],
  );
  return (
    <Stack gap="$sm">
      <SectionHeading title={t("transactionsTitle")} />
      {items.length === 0 ? (
        <Section grouped>
          <Text color="$colorSubtle" paddingVertical="$md">
            {t("paymentsHistoryEmpty")}
          </Text>
        </Section>
      ) : (
        days.map((day) => (
          <Section
            key={day.key}
            grouped
            title={formatChatDayLabel(day.atMs, lang, t)}
          >
            {day.items.map((item) => (
              <TransactionRow
                key={item.id}
                history={history}
                item={item}
                onPress={() =>
                  push({
                    kind: "transaction",
                    id: TransactionId.orThrow(item.id),
                  })
                }
              />
            ))}
          </Section>
        ))
      )}
      {visibleCount < items.length ? (
        <Button
          variant="ghost"
          alignSelf="center"
          onPress={() => setVisibleCount((count) => count + PAGE_SIZE)}
        >
          {t("loadMore")}
        </Button>
      ) : null}
    </Stack>
  );
}

/** The recurring payments and the transactions, opened from the wallet's History button. */
export function WalletHistoryScreen() {
  return (
    <AppScreen route={{ kind: "walletHistory" }}>
      <Stack gap="$xxl">
        <RecurringPayments />
        <Transactions />
      </Stack>
    </AppScreen>
  );
}
