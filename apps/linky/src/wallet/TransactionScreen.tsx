import type { TransactionId, TransactionRecord } from "@linky-fit/linksync";
import { useLiveValue } from "@linky-fit/linksync/react";
import { readRecurringRunRef } from "@linky-fit/recurring-payment";
import { useAtomSet } from "@linky-fit/linkstr-react";
import {
  readRepeatablePayment,
  type TransactionItem,
} from "@linky-fit/linky-core/lib/transactionHistory";
import { recurringPaymentPrefillAtom } from "@linky-fit/linky-core/state/wallet/recurring";
import { useTransactionsRepository } from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  signedAmountText,
  useTransactionHistory,
  type TransactionDetailEntry,
  type TransactionHistory,
} from "@linky-fit/linky-core/react/wallet/useTransactionHistory";
import { formatDateTime } from "@linky-fit/linky-core/utils/formatting";
import {
  Button,
  IconButton,
  ListRow,
  LoadingState,
  Pill,
  Row,
  Section,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useSaveTransactionLabel } from "@linky-fit/linky-core/react/wallet/useSaveLabel";
import { Redirect } from "expo-router";
import { useMemo } from "react";
import { useCopyText } from "../contacts/clipboard";
import { AppScreen } from "../navigation/AppScreen";
import { useNavigate, useRoute, useRouteItem } from "../navigation/navigate";
import { routePath, upOf } from "../navigation/routes";
import { UnitCyclePressable } from "./DisplayAmount";
import { PaymentLabelRow } from "./PaymentLabel";
import { TransactionAvatar } from "./TransactionRow";

const withoutScheme = (value: string) => value.replace(/^https?:\/\//u, "");
const idOf = (record: TransactionRecord) => record.id;

/** One transaction of the payment history: its row, then what is known about it. */
export function TransactionScreen() {
  const { t } = useTranslation();
  const route = useRoute("transaction");
  const records = useLiveValue<ReadonlyArray<TransactionRecord> | null>(
    useTransactionsRepository(),
    null,
  );
  const resolved = useRouteItem("transaction", "id", records, idOf);
  const history = useTransactionHistory();
  const up = routePath(
    upOf(route ?? { kind: "walletHistory" }) ?? { kind: "wallet" },
  );
  if (route === null || resolved._tag === "NotFound")
    return <Redirect href={up} />;
  // The history reads the same records itself and may answer a moment later.
  const id = resolved._tag === "Found" ? resolved.value.id : null;
  const item = id === null ? null : (history.transactionsById.get(id) ?? null);
  return (
    <AppScreen route={route}>
      {id === null || item === null ? (
        <LoadingState label={t("loading")} />
      ) : (
        <TransactionDetail history={history} id={id} item={item} />
      )}
    </AppScreen>
  );
}

function TransactionDetail({
  history,
  id,
  item,
}: {
  readonly history: TransactionHistory;
  readonly id: TransactionId;
  readonly item: TransactionItem;
}) {
  const { lang, t } = useTranslation();
  const saveLabel = useSaveTransactionLabel();
  const { push } = useNavigate();
  const setRecurringPrefill = useAtomSet(recurringPaymentPrefillAtom);
  const { facts, technical } = useMemo(
    () => history.buildDetails(item),
    [history, item],
  );
  const status = history.buildStatus(item);
  const contact = item.contactId
    ? history.contactsById.get(item.contactId)
    : undefined;
  const recurringPaymentId =
    readRecurringRunRef(item.details)?.recurringPaymentId ?? null;
  const repeatable = recurringPaymentId
    ? null
    : readRepeatablePayment(item, history.contactsById);
  return (
    <Stack gap="$xl" paddingTop="$sm">
      <Stack alignItems="center" gap="$sm">
        <TransactionAvatar history={history} item={item} size="lg" />
        <Text variant="title" textAlign="center" alignSelf="stretch">
          {history.buildTitle(item)}
        </Text>
        <UnitCyclePressable cycles={!item.unit || item.unit === "sat"}>
          <Text
            variant="amount"
            color={item.direction === "in" ? "$accentText" : "$colorStrong"}
            textAlign="center"
            fontVariant={["tabular-nums"]}
            testID="transaction-amount"
          >
            {signedAmountText(history, item)}
          </Text>
        </UnitCyclePressable>
        <Row>
          <Pill label={status.label} tone={status.tone} />
        </Row>
        {status.hint ? (
          <Text variant="caption" color="$colorMuted" textAlign="center">
            {status.hint}
          </Text>
        ) : null}
      </Stack>
      <Section grouped>
        <PaymentLabelRow
          label={item.label}
          onSave={(label) => saveLabel(id, label)}
        />
        {item.note ? (
          <ListRow
            title={item.note}
            wrapTitle
            description={t("paymentNoteLabel")}
            testID="transaction-note"
          />
        ) : null}
        <ListRow
          title={t("transactionWhen")}
          value={formatDateTime(item.createdAtSec * 1000, lang)}
        />
        {contact ? (
          <ListRow
            title={t("contact")}
            value={contact.name ?? undefined}
            testID="transaction-contact"
            onPress={() => push({ kind: "contact", id: contact.id })}
          />
        ) : null}
        <DetailRows entries={facts} />
      </Section>
      {technical.length > 0 ? (
        <Section title={t("transactionTechnicalDetails")} grouped>
          <DetailRows entries={technical} />
        </Section>
      ) : null}
      {recurringPaymentId ? (
        <Button
          variant="secondary"
          icon="Repeat"
          onPress={() =>
            push({ kind: "recurringPayment", id: recurringPaymentId })
          }
        >
          {t("recurringPaymentTitle")}
        </Button>
      ) : null}
      {repeatable ? (
        <Button
          variant="secondary"
          icon="Repeat"
          testID="transaction-repeat"
          onPress={() => {
            setRecurringPrefill(repeatable);
            push({ kind: "recurringPaymentNew" });
          }}
        >
          {t("recurringRepeatAction")}
        </Button>
      ) : null}
    </Stack>
  );
}

function DetailRows({
  entries,
}: {
  readonly entries: readonly TransactionDetailEntry[];
}) {
  const { t } = useTranslation();
  const copyText = useCopyText();
  return entries.flatMap((field, index) => {
    const key = `${field.label}:${index}`;
    if (field.wide)
      return field.values.map(({ copyValue = "", value }) => (
        <ListRow
          key={`${key}:${value}`}
          title={value}
          wrapTitle
          description={field.label}
          action={
            <IconButton
              icon="Copy"
              accessibilityLabel={t("copy")}
              onPress={() => void copyText(copyValue)}
            />
          }
        />
      ));
    return (
      <ListRow
        key={key}
        title={field.label}
        trailing={
          <Stack gap="$xxs" alignItems="flex-end">
            {field.values.map(({ copyValue, value }, valueIndex) =>
              copyValue ? (
                <Button
                  key={valueIndex}
                  variant="ghost"
                  size="sm"
                  icon="Copy"
                  tooltip={t("copy")}
                  onPress={() => void copyText(copyValue)}
                >
                  {value}
                </Button>
              ) : (
                <Text key={valueIndex} variant="label" color="$colorMuted">
                  {withoutScheme(value)}
                </Text>
              ),
            )}
          </Stack>
        }
      />
    );
  });
}
