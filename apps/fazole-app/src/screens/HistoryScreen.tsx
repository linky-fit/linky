import {
  Amount,
  Avatar,
  Button,
  Card,
  EmptyState,
  ListRow,
  Notice,
  Pill,
  Row,
  Sheet,
  size,
  space,
  Stack,
  Text,
  VirtualList,
} from "@linky-fit/ui";
import type { TransactionId } from "@linky-fit/domain";
import type { Pubkey } from "@linky-fit/linkstr";
import { useCallback, useMemo, useState } from "react";
import { copy } from "../copy";
import {
  canHideFromHistory,
  CzkAmount,
  directTransferCzk,
  groupByDay,
  relativeDay,
  type DirectTransfer,
  type HistoryDay,
  type HistoryEntry,
  type Payment,
} from "../domain";
import {
  formatCzk,
  formatCzkValue,
  formatDateTime,
  formatDay,
  formatTime,
  formatWhole,
  shortNpub,
} from "../format";
import { navigateTo } from "../platform/hashRoute";
import { paymentRoute } from "../routing";
import {
  useAppServices,
  useHistory,
  usePayerName,
  usePayerProfile,
} from "../services/react";
import { nowSeconds } from "../utils/time";
import { ConfirmDialog } from "./ConfirmDialog";
import { DetailRows, type Detail } from "./DetailRows";
import { PageTitle, WithTopBar } from "./Page";
import { methodIcons, methodLabel, statusTones } from "./paymentLabels";

/** `Page`'s narrow column inside its gutter. */
const COLUMN_WIDTH = size.sheetWidth - 2 * space.xl;

const dayTitle = (startSec: number, nowSec: number) => {
  const relative = relativeDay(startSec, nowSec);
  return relative === "today"
    ? copy.history.today
    : relative === "yesterday"
      ? copy.history.yesterday
      : formatDay(startSec);
};

type HistoryItem =
  | { readonly kind: "day"; readonly day: HistoryDay; readonly first: boolean }
  | {
      readonly kind: "entry";
      readonly entry: HistoryEntry;
      readonly firstInDay: boolean;
      readonly lastInDay: boolean;
    };

/** Day headings and entries as separate items, so the list mounts one screenful of a busy day at a time. */
const historyItems = (days: readonly HistoryDay[]): HistoryItem[] =>
  days.flatMap((day, dayIndex): HistoryItem[] => [
    { kind: "day", day, first: dayIndex === 0 },
    ...day.entries.map(
      (entry, i): HistoryItem => ({
        kind: "entry",
        entry,
        firstInDay: i === 0,
        lastInDay: i === day.entries.length - 1,
      }),
    ),
  ]);

const keyOfItem = (item: HistoryItem): string =>
  item.kind === "day" ? `day:${item.day.startSec}` : item.entry.id;

export function HistoryScreen() {
  const { history } = useAppServices();
  const entries = useHistory();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hidingId, setHidingId] = useState<TransactionId | null>(null);
  const [nowSec] = useState(nowSeconds);
  const selected = entries.find((entry) => entry.id === selectedId);
  const items = useMemo(() => historyItems(groupByDay(entries)), [entries]);
  const renderItem = useCallback(
    (item: HistoryItem) => (
      <Stack width="100%" maxWidth={COLUMN_WIDTH} alignSelf="center">
        {item.kind === "day" ? (
          <DayHeading day={item.day} first={item.first} nowSec={nowSec} />
        ) : (
          <EntryRow item={item} onSelect={setSelectedId} />
        )}
      </Stack>
    ),
    [nowSec],
  );

  return (
    <>
      <WithTopBar topBar={<PageTitle title={copy.sections.history} />}>
        <VirtualList
          testID="history-screen"
          data={items}
          keyOf={keyOfItem}
          renderItem={renderItem}
          gap="none"
          empty={
            <EmptyState
              icon="History"
              title={copy.history.emptyTitle}
              description={copy.history.emptyDescription}
            />
          }
        />
      </WithTopBar>
      <Sheet
        open={selected !== undefined}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
        title={copy.history.detail}
      >
        {selected ? (
          <EntryDetail
            entry={selected}
            onHide={() => {
              setSelectedId(null);
              setHidingId(selected.id);
            }}
          />
        ) : null}
      </Sheet>
      <ConfirmDialog
        open={hidingId !== null}
        onClose={() => setHidingId(null)}
        title={copy.history.hide}
        description={copy.history.hideConfirmDescription}
        confirm={copy.history.hide}
        destructive
        onConfirm={() => {
          if (hidingId !== null) void history.hide(hidingId);
          setHidingId(null);
        }}
      />
    </>
  );
}

function DayHeading({
  day,
  first,
  nowSec,
}: {
  readonly day: HistoryDay;
  readonly first: boolean;
  readonly nowSec: number;
}) {
  return (
    <Row
      justifyContent="space-between"
      paddingVertical="$sm"
      marginTop={first ? "$none" : "$xl"}
      marginBottom="$xs"
    >
      <Text eyebrow role="heading">
        {dayTitle(day.startSec, nowSec)}
      </Text>
      <Text
        variant="caption"
        color="$colorMuted"
        fontVariant={["tabular-nums"]}
      >
        {copy.history.dayTotal(formatCzk(day.paidTotal))}
      </Text>
    </Row>
  );
}

/** An entry on its slice of the day's card, whose corners and end padding fall to the first and last entry. */
function EntryRow({
  item: { entry, firstInDay, lastInDay },
  onSelect,
}: {
  readonly item: Extract<HistoryItem, { readonly kind: "entry" }>;
  readonly onSelect: (id: string) => void;
}) {
  const top = firstInDay ? "$card" : "$none";
  const bottom = lastInDay ? "$card" : "$none";
  return (
    <Card
      gap="$none"
      paddingTop={firstInDay ? "$sm" : "$none"}
      paddingBottom={lastInDay ? "$sm" : "$none"}
      borderTopLeftRadius={top}
      borderTopRightRadius={top}
      borderBottomLeftRadius={bottom}
      borderBottomRightRadius={bottom}
    >
      {entry.kind === "payment" ? (
        <PaymentRow
          payment={entry.payment}
          onPress={() => onSelect(entry.id)}
        />
      ) : (
        <DirectTransferRow
          transfer={entry.transfer}
          onPress={() => onSelect(entry.id)}
        />
      )}
    </Card>
  );
}

const paidInBitcoin = (payment: Payment): boolean =>
  payment.method === "lightning" || payment.method === "cashu";

function PaymentRow({
  payment,
  onPress,
}: {
  readonly payment: Payment;
  readonly onPress: () => void;
}) {
  const czk = formatCzk(payment.amountCzk);
  const amount = paidInBitcoin(payment) ? copy.history.bitcoinCzk(czk) : czk;
  return (
    <ListRow
      testID={`payment-row-${payment.id}`}
      icon={payment.method === null ? "QrCode" : methodIcons[payment.method]}
      title={
        payment.status === "cancelled" ? (
          <Text numberOfLines={1} textDecorationLine="line-through">
            {amount}
          </Text>
        ) : (
          amount
        )
      }
      description={rowDescription(payment)}
      trailing={
        payment.awaitingSave ? (
          <Pill size="sm" tone="warning" label={copy.history.unsaved} />
        ) : payment.status === "paid" ? undefined : (
          <Pill
            size="sm"
            tone={statusTones[payment.status]}
            label={copy.statuses[payment.status]}
          />
        )
      }
      chevron={false}
      onPress={onPress}
    />
  );
}

/** A direct transfer: its CZK value at its rate, or its sats without one. */
function DirectTransferRow({
  transfer,
  onPress,
}: {
  readonly transfer: DirectTransfer;
  readonly onPress: () => void;
}) {
  const payer = usePayerName(transfer.payerPubkey);
  const czk = directTransferCzk(transfer);
  return (
    <ListRow
      testID={`direct-row-${transfer.id}`}
      icon="HandCoins"
      title={
        czk === null
          ? copy.satAmount(formatWhole(transfer.sats))
          : copy.history.bitcoinCzk(formatCzk(czk))
      }
      description={copy.history.row(
        formatTime(transfer.receivedAtSec),
        copy.history.direct,
        payer,
      )}
      chevron={false}
      onPress={onPress}
    />
  );
}

const rowDescription = (payment: Payment): string => {
  const row = copy.history.row(
    formatTime(payment.createdAtSec),
    methodLabel(payment),
  );
  return payment.tipCzk === null
    ? row
    : `${row} · ${copy.history.tipped(formatCzk(payment.tipCzk))}`;
};

const amountDetails = (payment: Payment): Detail[] =>
  payment.tipCzk === null
    ? []
    : [
        {
          label: copy.history.amount,
          value: formatCzk(CzkAmount.make(payment.amountCzk - payment.tipCzk)),
        },
        { label: copy.history.tip, value: formatCzk(payment.tipCzk) },
        { label: copy.history.total, value: formatCzk(payment.amountCzk) },
      ];

const paymentDetails = (payment: Payment): Detail[] => [
  ...amountDetails(payment),
  ...(payment.method === null
    ? []
    : [{ label: copy.history.method, value: copy.methods[payment.method] }]),
  ...(payment.bitcoin !== null && payment.method !== "bank"
    ? [
        {
          label: copy.payment.sats,
          value: copy.satAmount(formatWhole(payment.bitcoin.sats)),
        },
      ]
    : []),
  { label: copy.payment.vs, value: payment.vs },
  { label: copy.history.created, value: formatDateTime(payment.createdAtSec) },
  ...(payment.paidAtSec === null
    ? []
    : [
        {
          label: copy.history.paidAt,
          value: formatDateTime(payment.paidAtSec),
        },
      ]),
];

function EntryDetail({
  entry,
  onHide,
}: {
  readonly entry: HistoryEntry;
  readonly onHide: () => void;
}) {
  return (
    <Stack gap="$lg">
      {entry.kind === "payment" ? (
        <PaymentDetail payment={entry.payment} />
      ) : (
        <DirectTransferDetail transfer={entry.transfer} />
      )}
      {canHideFromHistory(entry) ? (
        <Button
          testID="history-hide"
          variant="ghost"
          icon="Trash2"
          onPress={onHide}
        >
          {copy.history.hide}
        </Button>
      ) : null}
    </Stack>
  );
}

const directTransferDetails = (transfer: DirectTransfer): Detail[] => {
  const czk = directTransferCzk(transfer);
  return [
    ...(transfer.note === null
      ? []
      : [{ label: copy.history.note, value: transfer.note }]),
    {
      label: copy.history.amount,
      value: copy.history.directAmount(
        formatWhole(transfer.sats),
        czk === null ? null : formatCzkValue(czk),
      ),
    },
    {
      label: copy.history.receivedAt,
      value: formatDateTime(transfer.receivedAtSec),
    },
  ];
};

function DirectTransferDetail({
  transfer,
}: {
  readonly transfer: DirectTransfer;
}) {
  const czk = directTransferCzk(transfer);
  return (
    <Stack gap="$lg" paddingTop="$sm" testID="direct-transfer-detail">
      <Stack alignItems="center" gap="$sm">
        <Amount
          value={formatWhole(transfer.sats)}
          unit={copy.sat}
          size="md"
          caption={
            czk === null ? undefined : copy.approxCzk(formatCzkValue(czk))
          }
        />
        <Row justifyContent="center">
          <Pill tone="accent" label={copy.history.direct} />
        </Row>
      </Stack>
      <Payer pubkey={transfer.payerPubkey} />
      <DetailRows details={directTransferDetails(transfer)} />
    </Stack>
  );
}

function PaymentDetail({ payment }: { readonly payment: Payment }) {
  const { payments } = useAppServices();
  return (
    <Stack gap="$lg" paddingTop="$sm" testID="payment-detail">
      <Stack alignItems="center" gap="$sm">
        <Amount
          value={formatCzkValue(payment.amountCzk)}
          unit={copy.czk}
          size="md"
        />
        <Row justifyContent="center">
          <Pill
            tone={statusTones[payment.status]}
            label={copy.statuses[payment.status]}
          />
        </Row>
      </Stack>
      {payment.payerPubkey === null ? null : (
        <Payer pubkey={payment.payerPubkey} />
      )}
      <DetailRows details={paymentDetails(payment)} />
      {payment.awaitingSave ? (
        <Notice
          tone="warning"
          title={copy.history.unsaved}
          description={copy.history.unsavedDescription}
        />
      ) : null}
      {payment.status === "pending" ? (
        <Stack gap="$sm">
          <Button
            testID="history-show-qr"
            icon="QrCode"
            onPress={() => navigateTo(paymentRoute(payment.id))}
          >
            {copy.history.showQr}
          </Button>
          <Button
            testID="history-cancel"
            variant="ghost"
            icon="X"
            onPress={() => void payments.cancel(payment.id)}
          >
            {copy.payment.cancel}
          </Button>
        </Stack>
      ) : null}
    </Stack>
  );
}

/** Who sent the sats, by their Nostr name and photo once a relay answers. */
function Payer({ pubkey }: { readonly pubkey: Pubkey }) {
  const profile = usePayerProfile(pubkey);
  const name = profile?.name ?? shortNpub(pubkey);
  return (
    <Row justifyContent="center" gap="$sm" testID="payment-payer">
      <Avatar
        name={name}
        uri={profile?.picture ?? undefined}
        size="sm"
        raised
      />
      <Text color="$colorSubtle">{copy.payment.paidFrom(name)}</Text>
    </Row>
  );
}
