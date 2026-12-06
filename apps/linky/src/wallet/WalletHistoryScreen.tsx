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
  ListRow,
  opacity,
  Pill,
  Row,
  Section,
  Stack,
  Text,
  VirtualList,
} from "@linky-fit/ui";
import { useCallback, useMemo, type ReactElement } from "react";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate } from "../navigation/navigate";
import { OnchainTransferRow } from "./onchain/OnchainParts";
import { ContactSummaryAvatar } from "./recurring/RecurringPaymentScreens";
import { TransactionRow } from "./TransactionRow";

type HistoryListItem =
  | {
      readonly kind: "dayHeader";
      readonly key: string;
      readonly atMs: number;
    }
  | {
      readonly kind: "entry";
      readonly key: string;
      readonly entry: HistoryEntry;
      readonly firstInDay: boolean;
      readonly lastInDay: boolean;
    };

const keyOfItem = (item: HistoryListItem) => item.key;

const calendarDayKey = (atMs: number): string => {
  const d = new Date(atMs);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

/**
 * Flattens entries into day-heading and row items so VirtualList mounts one
 * screenful of rows at a time instead of whole multi-dozen-row day cards.
 */
const toHistoryListItems = (
  entries: ReadonlyArray<HistoryEntry>,
): HistoryListItem[] => {
  const rows: HistoryListItem[] = [];
  let currentDayKey = "";
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const atMs = historyEntryTime(entry) * 1000;
    const dayKey = calendarDayKey(atMs);
    const firstInDay = dayKey !== currentDayKey;
    if (firstInDay) {
      currentDayKey = dayKey;
      rows.push({ kind: "dayHeader", key: `day:${dayKey}:${i}`, atMs });
    }
    const next = entries[i + 1];
    const lastInDay =
      next === undefined ||
      calendarDayKey(historyEntryTime(next) * 1000) !== dayKey;
    rows.push({
      kind: "entry",
      key:
        entry.kind === "onchainTransfer"
          ? `onchain:${entry.transfer.id}`
          : `tx:${entry.item.id}`,
      entry,
      firstInDay,
      lastInDay,
    });
  }
  return rows;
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

/** The recurring payments and the transactions, opened from the wallet's History button. */
export function WalletHistoryScreen() {
  const history = useTransactionHistory();
  const { lang, t } = useTranslation();
  const { push } = useNavigate();
  const items = history.entries;
  const openTransaction = useCallback(
    (id: string) =>
      push({ kind: "transaction", id: TransactionId.orThrow(id) }),
    [push],
  );
  const listItems = useMemo(() => toHistoryListItems(items), [items]);
  const renderItem = useCallback(
    (item: HistoryListItem): ReactElement => {
      if (item.kind === "dayHeader") {
        return (
          <Text
            eyebrow
            role="heading"
            paddingVertical="$sm"
            paddingHorizontal="$md"
          >
            {formatChatDayLabel(item.atMs, lang, t)}
          </Text>
        );
      }
      return (
        <Stack
          paddingHorizontal="$md"
          backgroundColor="$surface"
          overflow="hidden"
          borderTopLeftRadius={item.firstInDay ? "$card" : "$none"}
          borderTopRightRadius={item.firstInDay ? "$card" : "$none"}
          borderBottomLeftRadius={item.lastInDay ? "$card" : "$none"}
          borderBottomRightRadius={item.lastInDay ? "$card" : "$none"}
          marginBottom={item.lastInDay ? "$sm" : "$none"}
        >
          {item.entry.kind === "onchainTransfer" ? (
            <OnchainTransferRow transfer={item.entry.transfer} />
          ) : (
            <TransactionRow
              history={history}
              item={item.entry.item}
              onSelect={openTransaction}
            />
          )}
        </Stack>
      );
    },
    [history, lang, openTransaction, t],
  );
  const header = useMemo(
    () => (
      <Stack gap="$xxl" paddingBottom="$sm">
        <RecurringPayments />
        <SectionHeading title={t("transactionsTitle")} />
      </Stack>
    ),
    [t],
  );
  const empty = useMemo(
    () => (
      <Section grouped>
        <Text color="$colorSubtle" paddingVertical="$md">
          {t("paymentsHistoryEmpty")}
        </Text>
      </Section>
    ),
    [t],
  );
  return (
    <AppScreen route={{ kind: "walletHistory" }} fill>
      <VirtualList
        data={listItems}
        keyOf={keyOfItem}
        renderItem={renderItem}
        header={header}
        empty={empty}
        gap="none"
      />
    </AppScreen>
  );
}
