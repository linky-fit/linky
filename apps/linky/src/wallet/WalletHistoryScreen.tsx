import { TransactionId } from "@linky-fit/linksync";
import {
  recurringAmountSat,
  recurringOrderState,
} from "@linky-fit/recurring-payment";
import { formatRecurringAmountText } from "@linky-fit/linky-core/lib/recurringAmount";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useWalletInventory } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import {
  historyEntryTime,
  type HistoryEntry,
} from "@linky-fit/linky-core/lib/onchainTransferHistory";
import { describeRecurringInterval } from "@linky-fit/linky-core/lib/recurringPaymentDisplay";
import { useContactSummaries } from "@linky-fit/linky-core/react/contacts/useContactSummaries";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  recurringRecipientLabel,
  useRecurringPaymentOrders,
} from "@linky-fit/linky-core/react/wallet/useRecurringPaymentOrders";
import { useTransactionHistory } from "@linky-fit/linky-core/react/wallet/useTransactionHistory";
import {
  formatChatDayLabel,
  formatClockTime,
} from "@linky-fit/linky-core/utils/formatting";
import {
  Avatar,
  Button,
  ListRow,
  opacity,
  Pill,
  Row,
  Section,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useMemo, useState } from "react";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate } from "../navigation/navigate";
import { OnchainTransferRow } from "./onchain/OnchainParts";
import { ContactSummaryAvatar } from "./recurring/RecurringPaymentScreens";
import { TransactionRow } from "./TransactionRow";

const PAGE_SIZE = 50;

/** Runs of entries from the same calendar day, newest first like the entries. */
const groupByDay = (entries: ReadonlyArray<HistoryEntry>) => {
  const days: { key: string; atMs: number; entries: HistoryEntry[] }[] = [];
  for (const entry of entries) {
    const atMs = historyEntryTime(entry) * 1000;
    const key = new Date(atMs).toDateString();
    const last = days.at(-1);
    if (last?.key === key) last.entries.push(entry);
    else days.push({ key, atMs, entries: [entry] });
  }
  return days;
};

function SectionHeading({ title }: { readonly title: string }) {
  return (
    <Row alignItems="center" minHeight="$controlSm">
      <Text variant="title" bold color="$colorStrong" role="heading" flex={1}>
        {title}
      </Text>
    </Row>
  );
}

/** The recurring payments with their amount, interval and next run, each opening its own screen, and the way to add one. */
function RecurringPayments() {
  const { lang, t } = useTranslation();
  const { push } = useNavigate();
  const orders = useRecurringPaymentOrders();
  const contacts = useContactSummaries();
  const mintBalances = useWalletInventory().balances.perMint;
  const { displayCurrency, fiatRates, formatDisplayedAmountParts } =
    useDisplayAmounts();
  const addLabel = t("recurringPaymentNewTitle");
  const mintBalanceSat = (mintUrl: string) =>
    mintBalances.find((entry) => entry.mint === mintUrl)?.amount ?? 0;
  const nextDueText = (atSec: number) =>
    t("recurringNextAt").replace(
      "{date}",
      `${formatChatDayLabel(atSec * 1000, lang, t)} ${formatClockTime(atSec, lang)}`,
    );
  return (
    <Stack gap="$sm">
      <SectionHeading title={t("recurringPaymentsTitle")} />
      <Section grouped>
        {orders.map((order) => {
          const state = recurringOrderState(order);
          const amountSat = recurringAmountSat(order.amount, fiatRates);
          const underfunded =
            state === "active" &&
            amountSat !== null &&
            mintBalanceSat(order.mintUrl) < amountSat;
          return (
            <Stack
              key={order.id}
              testID="recurring-order-card"
              opacity={state === "active" ? 1 : opacity.disabled}
            >
              <ListRow
                leading={
                  <ContactSummaryAvatar
                    contact={contacts.get(order.contactId)}
                  />
                }
                title={recurringRecipientLabel(order, contacts)}
                description={
                  <Stack gap="$xxs">
                    {order.note ? (
                      <Text
                        variant="caption"
                        color="$colorSubtle"
                        numberOfLines={1}
                        testID="recurring-order-note"
                      >
                        {order.note}
                      </Text>
                    ) : null}
                    <Row gap="$sm" flexWrap="wrap" alignItems="center">
                      <Text variant="caption" color="$colorMuted">
                        {state === "paused"
                          ? t("recurringStatusPaused")
                          : nextDueText(order.schedule.nextDueAtSec)}
                      </Text>
                      <Pill
                        size="sm"
                        tone="neutral"
                        label={describeRecurringInterval(
                          order.schedule.interval,
                          t,
                        )}
                      />
                      {underfunded ? (
                        <Text
                          variant="caption"
                          color="$warningText"
                          testID="recurring-underfunded-hint"
                        >
                          {t("recurringInsufficientFundsHint")}
                        </Text>
                      ) : null}
                    </Row>
                  </Stack>
                }
                trailing={
                  <Text
                    variant="label"
                    bold
                    color="$colorStrong"
                    fontVariant={["tabular-nums"]}
                  >
                    {formatRecurringAmountText(order.amount, {
                      displayCurrency,
                      fiatRates,
                      formatSat: formatDisplayedAmountParts,
                      lang,
                    })}
                  </Text>
                }
                chevron={false}
                onPress={() => push({ kind: "recurringPayment", id: order.id })}
              />
            </Stack>
          );
        })}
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

/** The transactions and the finished on-chain transfers by day, fifty more per press. */
function Transactions() {
  const history = useTransactionHistory();
  const { lang, t } = useTranslation();
  const { push } = useNavigate();
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const items = history.entries;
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
            {day.entries.map((entry) =>
              entry.kind === "onchainTransfer" ? (
                <OnchainTransferRow
                  key={entry.transfer.id}
                  transfer={entry.transfer}
                />
              ) : (
                <TransactionRow
                  key={entry.item.id}
                  history={history}
                  item={entry.item}
                  onPress={() =>
                    push({
                      kind: "transaction",
                      id: TransactionId.orThrow(entry.item.id),
                    })
                  }
                />
              ),
            )}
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
