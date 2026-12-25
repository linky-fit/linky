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
  GroupedSectionRow,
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

interface HistoryListItem {
  readonly key: string;
  readonly entry: HistoryEntry;
  /** The day's time, set on its first entry, which carries the day's title. */
  readonly dayAtMs: number | undefined;
  readonly lastInDay: boolean;
}

const keyOfItem = (item: HistoryListItem) => item.key;

/** One item per entry, so VirtualList mounts one screenful of rows at a time. */
const toHistoryListItems = (
  entries: ReadonlyArray<HistoryEntry>,
): HistoryListItem[] => {
  const days = entries.map((entry) =>
    new Date(historyEntryTime(entry) * 1000).toDateString(),
  );
  return entries.map((entry, i) => ({
    key:
      entry.kind === "onchainTransfer"
        ? `onchain:${entry.transfer.id}`
        : `tx:${entry.item.id}`,
    entry,
    dayAtMs:
      days[i - 1] === days[i] ? undefined : historyEntryTime(entry) * 1000,
    lastInDay: days[i + 1] !== days[i],
  }));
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
  const { balances, loaded } = useWalletInventory();
  const { displayCurrency, fiatRates, formatDisplayedAmountParts } =
    useDisplayAmounts();
  const addLabel = t("recurringPaymentNewTitle");
  const mintBalanceSat = (mintUrl: string) =>
    balances.perMint.find((entry) => entry.mint === mintUrl)?.amount ?? 0;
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
            loaded &&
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
    (item: HistoryListItem): ReactElement => (
      <Stack paddingBottom={item.lastInDay ? "$sm" : "$none"}>
        <GroupedSectionRow
          title={
            item.dayAtMs === undefined
              ? undefined
              : formatChatDayLabel(item.dayAtMs, lang, t)
          }
          first={item.dayAtMs !== undefined}
          last={item.lastInDay}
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
        </GroupedSectionRow>
      </Stack>
    ),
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
