import { isFeatureEnabled } from "@linky-fit/linky-core/platform/features";
import type { MintUrl } from "@linky-fit/linkshu";
import { RecurringMintRow } from "../PaymentMint";
import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import {
  formatFixedRecurringAmountText,
  formatRecurringAmountText,
  recurringAmountFromInput,
} from "@linky-fit/linky-core/lib/recurringAmount";
import {
  dateTimeLocalToEpoch,
  describeRecurringInterval,
  epochToDateTimeLocal,
  nextFullHourSec,
  recurringLastRunLabel,
} from "@linky-fit/linky-core/lib/recurringPaymentDisplay";
import { keepsRecurringSchedule } from "@linky-fit/linky-core/lib/recurringPaymentStore";
import {
  contactSummaryLabel,
  isPayableContact,
  useContactSummaries,
  type ContactSummary,
} from "@linky-fit/linky-core/react/contacts/useContactSummaries";
import { useLinkyContact } from "@linky-fit/linky-core/react/contacts/useLinkyContact";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  useAmountInputKeypad,
  type UseAmountInputKeypadParams,
} from "@linky-fit/linky-core/react/wallet/useAmountInputKeypad";
import { recurringRecipientLabel } from "@linky-fit/linky-core/react/wallet/useRecurringPaymentOrders";
import { useRecurringPaymentsActions } from "@linky-fit/linky-core/react/wallet/useRecurringPaymentsActions";
import { walletOpRunningAtom } from "@linky-fit/linky-core/state/wallet/opQueue";
import {
  recurringPaymentOrdersAtom,
  recurringPaymentPrefillAtom,
} from "@linky-fit/linky-core/state/wallet/recurring";
import {
  formatTimeAgo,
  normalizeLocale,
} from "@linky-fit/linky-core/utils/formatting";
import {
  isFiatDisplayCurrency,
  type DisplayCurrency,
} from "@linky-fit/linky-core/utils/displayAmounts";
import { formatMintHost } from "@linky-fit/linky-core/utils/mint";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import {
  currentTimeZone,
  isFiatRecurringAmount,
  nextDueAfter,
  recurringAmountSat,
  recurringDueAt,
  recurringFiatValue,
  recurringOrderState,
  type RecurringAmount,
  type RecurringInterval,
  type RecurringIntervalUnit,
  type RecurringPaymentOrder,
} from "@linky-fit/recurring-payment";
import {
  Amount,
  Avatar,
  Button,
  DateTimeField,
  EmptyState,
  IconButton,
  ListRow,
  LoadingState,
  Notice,
  Pill,
  Row,
  SegmentedControl,
  Stack,
  Text,
  TextField,
  VirtualList,
  type AvatarSize,
} from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { readClipboardText } from "../../contacts/clipboard";
import { AppScreen } from "../../navigation/AppScreen";
import { useNavigate, useRoute, useRouteItem } from "../../navigation/navigate";
import { routePath, upOf, type Route } from "../../navigation/routes";
import { AmountKeypad } from "../AmountKeypad";
import { UnitCyclePressable } from "../DisplayAmount";
import { PaymentNoteInput } from "../PaymentNoteInput";
import { useSingleFlight } from "../useSingleFlight";

type Frequency = Extract<RecurringIntervalUnit, "day" | "week" | "month">;

const FREQUENCIES: ReadonlyArray<{ key: Frequency; label: I18nKey }> = [
  { key: "day", label: "recurringPresetDaily" },
  { key: "week", label: "recurringPresetWeekly" },
  { key: "month", label: "recurringPresetMonthly" },
];

const isFrequency = (unit: RecurringIntervalUnit): unit is Frequency =>
  unit === "day" || unit === "week" || unit === "month";

const MONTHLY: RecurringInterval = { unit: "month", count: 1 };

const idOf = (order: RecurringPaymentOrder) => order.id;

type AmountDisplay = NonNullable<UseAmountInputKeypadParams["initialDisplay"]>;

interface FormInitial {
  /** Sat amount for the keypad; empty for a fresh form. */
  readonly amountSat: string;
  /** Exact fiat text for the keypad when the payment is fixed in a fiat currency. */
  readonly amountDisplay: AmountDisplay | null;
  readonly contactId: string;
  readonly note: string;
  /** Set when the form was opened from a completed payment. */
  readonly repeatsPayment: boolean;
}

/** Whether the app shows the amount converted from the unit it is fixed in. */
const isConverted = (amount: RecurringAmount, shownIn: DisplayCurrency) =>
  shownIn !== "hidden" &&
  amount.unit !== shownIn &&
  (isFiatRecurringAmount(amount) || isFiatDisplayCurrency(shownIn));

const useDateFormat = () => {
  const { lang } = useTranslation();
  const formatter = useMemo(
    () =>
      new Intl.DateTimeFormat(normalizeLocale(lang), {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }),
    [lang],
  );
  return (epochSec: number) => formatter.format(new Date(epochSec * 1000));
};

export function ContactSummaryAvatar({
  contact,
  size,
}: {
  readonly contact: ContactSummary | undefined;
  readonly size?: AvatarSize;
}) {
  const pictureByNpub = useNostrPictureByNpub();
  const npub = contact?.npub ?? null;
  return (
    <Avatar
      name={contact?.name ?? ""}
      uri={contactPictureUrl(npub, pictureByNpub) ?? undefined}
      icon={npub ? undefined : "Zap"}
      size={size}
    />
  );
}

const keyOf = (contact: ContactSummary) => contact.id;

/** A searchable list of the payable contacts, optionally pinning the Linky team on top, that picks one. */
function ContactPicker({
  contacts,
  linky,
  onPick,
}: {
  readonly contacts: ReadonlyArray<ContactSummary>;
  readonly linky: ContactSummary | null;
  readonly onPick: (contact: ContactSummary) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const shown = contacts
    .filter(
      (candidate) =>
        candidate.id !== linky?.id &&
        (!query ||
          [candidate.name, candidate.lnAddress, candidate.npub].some((value) =>
            value?.toLowerCase().includes(query),
          )),
    )
    .sort((a, b) =>
      contactSummaryLabel(a).localeCompare(contactSummaryLabel(b)),
    );
  return (
    <VirtualList
      data={shown}
      keyOf={keyOf}
      header={
        <Stack gap="$md" paddingBottom="$sm">
          <TextField
            label={t("recurringChooseContact")}
            value={search}
            onChangeText={setSearch}
            placeholder={t("contactsSearchPlaceholder")}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
          />
          {query || !linky ? null : (
            <ListRow
              testID="recurring-picker-linky"
              leading={<ContactSummaryAvatar contact={linky} />}
              title={contactSummaryLabel(linky)}
              description={t("supportLinkyPickerHint")}
              onPress={() => onPick(linky)}
            />
          )}
        </Stack>
      }
      empty={
        query || !linky ? (
          <EmptyState title={t("recurringNoPayableContacts")} />
        ) : undefined
      }
      renderItem={(candidate) => (
        <ListRow
          testID="recurring-picker-contact"
          leading={<ContactSummaryAvatar contact={candidate} />}
          title={contactSummaryLabel(candidate)}
          description={
            candidate.name && candidate.lnAddress
              ? candidate.lnAddress
              : undefined
          }
          onPress={() => onPick(candidate)}
        />
      )}
    />
  );
}

/** A new recurring payment, prefilled from a completed payment or an old link when the opener left one. */
export function RecurringPaymentNewScreen() {
  const route = useRoute("recurringPaymentNew");
  const [prefill, setPrefill] = useAtom(recurringPaymentPrefillAtom);
  // The prefill is read once, so leaving and opening the form again starts fresh.
  const [initial] = useState(
    (): FormInitial => ({
      amountSat: prefill?.amountSat == null ? "" : String(prefill.amountSat),
      amountDisplay: null,
      contactId: prefill?.contactId ?? "",
      note: "",
      repeatsPayment: prefill !== null && prefill.amountSat !== null,
    }),
  );
  useEffect(() => setPrefill(null), [setPrefill]);
  if (route === null) return null;
  return <RecurringPaymentForm route={route} initial={initial} order={null} />;
}

/** An existing recurring payment's fields, saved in place. */
export function RecurringPaymentEditScreen() {
  const { t } = useTranslation();
  const route = useRoute("recurringPaymentEdit");
  const orders = useAtomValue(recurringPaymentOrdersAtom);
  const order = useRouteItem("recurringPaymentEdit", "id", orders, idOf);
  if (route === null || order._tag === "NotFound")
    return (
      <Redirect
        href={routePath((route && upOf(route)) ?? { kind: "walletHistory" })}
      />
    );
  return order._tag === "Loading" ? (
    <AppScreen route={route}>
      <LoadingState label={t("loading")} />
    </AppScreen>
  ) : (
    <EditForm key={order.value.id} route={route} order={order.value} />
  );
}

function EditForm({
  route,
  order,
}: {
  readonly route: Route;
  readonly order: RecurringPaymentOrder;
}) {
  const { fiatRates } = useDisplayAmounts();
  // The form takes its initial values once; later rate or order changes must not reset what the user is typing.
  const [initial] = useState((): FormInitial => {
    const amountSat = recurringAmountSat(order.amount, fiatRates);
    return {
      amountSat: amountSat === null ? "" : String(amountSat),
      amountDisplay: isFiatRecurringAmount(order.amount)
        ? {
            currency: order.amount.unit,
            value: String(recurringFiatValue(order.amount)),
          }
        : null,
      contactId: order.contactId,
      note: order.note ?? "",
      repeatsPayment: false,
    };
  });
  return <RecurringPaymentForm route={route} initial={initial} order={order} />;
}

/** The form in its screen's frame, which the contact picker fills with a list of its own until a recipient is picked. */
function RecurringPaymentForm({
  route,
  initial,
  order,
}: {
  readonly route: Route;
  readonly initial: FormInitial;
  readonly order: RecurringPaymentOrder | null;
}) {
  const { lang, t } = useTranslation();
  const displayAmounts = useDisplayAmounts();
  const { displayCurrency, fiatRates } = displayAmounts;
  const { replace } = useNavigate();
  const walletBusy = useAtomValue(walletOpRunningAtom);
  const { createRecurringPayment, updateRecurringPayment } =
    useRecurringPaymentsActions();
  const [sourceMint, setSourceMint] = useState<MintUrl>();
  const contacts = useContactSummaries();
  const linky = useLinkyContact();
  const formatDate = useDateFormat();

  const [contactId, setContactId] = useState(initial.contactId);
  // The Linky team picked before its new row is read back.
  const [savingLinky, setSavingLinky] = useState<string | null>(null);
  const [amount, setAmount] = useState(initial.amountSat);
  const [amountEdited, setAmountEdited] = useState(false);
  const [note, setNote] = useState(initial.note);
  // Both null until picked, so an edit follows a schedule that changes meanwhile.
  const [pickedFrequency, setPickedFrequency] = useState<Frequency | null>(
    null,
  );
  const [firstRunText, setFirstRunText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const amountInput = useAmountInputKeypad({
    amount,
    displayAmounts,
    initialDisplay: initial.amountDisplay,
    onAmountChange: (next) => {
      setAmount(next);
      setAmountEdited(true);
    },
    readClipboardText,
  });

  const contact = contactId ? contacts.get(contactId) : undefined;
  const interval: RecurringInterval = pickedFrequency
    ? { unit: pickedFrequency, count: 1 }
    : (order?.schedule.interval ?? MONTHLY);
  const timeZone = currentTimeZone();
  // Repeating a finished payment starts one period later; a fresh one at the next full hour.
  const [openedAtSec] = useState(nowSeconds);
  const newFirstRunSec = initial.repeatsPayment
    ? recurringDueAt(openedAtSec, interval, 1, timeZone)
    : nextFullHourSec(openedAtSec);
  const defaultFirstRunSec = order?.schedule.nextDueAtSec ?? newFirstRunSec;
  const firstRunSec =
    firstRunText === null
      ? defaultFirstRunSec
      : dateTimeLocalToEpoch(firstRunText);
  // The picker has minute precision, so the current minute still counts.
  const earliestFirstRunSec = Math.floor(nowSeconds() / 60) * 60;
  const keptSchedule =
    order &&
    firstRunSec !== null &&
    keepsRecurringSchedule(order, { firstDueAtSec: firstRunSec, interval })
      ? order.schedule
      : null;
  const firstRunInPast =
    keptSchedule === null &&
    firstRunSec !== null &&
    firstRunSec < earliestFirstRunSec;
  const secondRunSec =
    firstRunSec === null
      ? null
      : keptSchedule
        ? nextDueAfter(keptSchedule, Math.max(firstRunSec, nowSeconds()))
        : recurringDueAt(firstRunSec, interval, 1, timeZone);

  const recurringAmount =
    order && !amountEdited
      ? order.amount
      : recurringAmountFromInput({
          amountSat: amount,
          displayCurrency,
          displayValue: amountInput.inputDisplayValue,
          fiatRates,
        });
  const showsFixedAmount =
    order !== null &&
    displayCurrency !== "hidden" &&
    (isFiatRecurringAmount(order.amount) ||
      isFiatDisplayCurrency(displayCurrency));
  // The screen stays pressable while the stack animates it away, so a save that went through stays done.
  const saved = useRef(false);
  const save = useSingleFlight(async () => {
    if (!contact || saved.current) return;
    if (recurringAmount === null || firstRunSec === null) {
      setError(t("recurringInvalidForm"));
      return;
    }
    if (firstRunInPast) {
      setError(t("recurringFirstRunInPast"));
      return;
    }
    const input = {
      amount: recurringAmount,
      contactId: contact.id,
      firstDueAtSec: firstRunSec,
      interval,
      note: note.trim() || null,
    };
    const wrote = order
      ? await updateRecurringPayment(order, input)
      : await createRecurringPayment(input, sourceMint);
    if (!wrote) {
      setError(t("recurringInvalidForm"));
      return;
    }
    saved.current = true;
    replace(
      order
        ? { kind: "recurringPayment", id: order.id }
        : { kind: "walletHistory" },
    );
  });

  if (!contact) {
    if (savingLinky !== null && savingLinky === contactId)
      return (
        <AppScreen route={route}>
          <LoadingState label={t("loading")} />
        </AppScreen>
      );
    return (
      <AppScreen route={route} fill>
        <ContactPicker
          contacts={[...contacts.values()].filter(isPayableContact)}
          linky={
            isFeatureEnabled("recurringSupportLinky") ? linky.contact : null
          }
          onPick={(picked) => {
            if (picked.id !== linky.contact.id) return setContactId(picked.id);
            const id = linky.ensure();
            if (id === null) return;
            if (!linky.saved) setSavingLinky(id);
            setContactId(id);
          }}
        />
      </AppScreen>
    );
  }

  const canSave =
    recurringAmount !== null &&
    firstRunSec !== null &&
    !firstRunInPast &&
    !walletBusy;
  return (
    <AppScreen route={route}>
      <Stack gap="$lg" width="100%" maxWidth="$form" alignSelf="center">
        <Row gap="$md" alignItems="center">
          <ContactSummaryAvatar contact={contact} size="md" />
          <Stack flex={1} gap="$xxs" alignItems="flex-start">
            <Text
              variant="title"
              numberOfLines={1}
              testID="recurring-recipient-name"
            >
              {contactSummaryLabel(contact)}
            </Text>
            <Button variant="ghost" size="sm" onPress={() => setContactId("")}>
              {t("recurringChangeRecipient")}
            </Button>
          </Stack>
        </Row>
        <AmountKeypad
          amount={amount}
          input={amountInput}
          caption={
            showsFixedAmount
              ? t(
                  amountEdited
                    ? "recurringAmountWasFixed"
                    : "recurringAmountFixed",
                ).replace(
                  "{amount}",
                  formatFixedRecurringAmountText(order.amount, lang),
                )
              : undefined
          }
          below={<PaymentNoteInput onChange={setNote} value={note} />}
        />
        <Stack gap="$xs">
          <Text variant="label">{t("recurringFrequencyLabel")}</Text>
          <SegmentedControl
            accessibilityLabel={t("recurringFrequencyLabel")}
            value={isFrequency(interval.unit) ? interval.unit : "month"}
            options={FREQUENCIES.map((option) => ({
              value: option.key,
              label: t(option.label),
            }))}
            onValueChange={setPickedFrequency}
          />
        </Stack>
        <DateTimeField
          label={order ? t("recurringNextRun") : t("recurringFirstRunLabel")}
          testID="recurring-first-run"
          confirmLabel={t("done")}
          min={epochToDateTimeLocal(earliestFirstRunSec)}
          value={firstRunText ?? epochToDateTimeLocal(defaultFirstRunSec)}
          onChangeText={(text) =>
            setFirstRunText(
              text === epochToDateTimeLocal(defaultFirstRunSec) ? null : text,
            )
          }
          error={firstRunInPast ? t("recurringFirstRunInPast") : undefined}
          hint={
            secondRunSec === null
              ? t("recurringInvalidForm")
              : t("recurringSummaryNext").replace(
                  "{date}",
                  formatDate(secondRunSec),
                )
          }
        />
        {order ? (
          <ListRow
            title={t("recurringMintLabel")}
            value={formatMintHost(order.mintUrl)}
          />
        ) : (
          <RecurringMintRow
            sourceMint={sourceMint}
            onSelect={setSourceMint}
            disabled={save.busy || walletBusy}
          />
        )}
        {error ? <Notice tone="danger" title={error} /> : null}
        <Text variant="caption" color="$colorMuted">
          {t("recurringOnlyWhileOpen")}
        </Text>
        <Button
          icon="Repeat"
          testID="recurring-save"
          loading={save.busy}
          disabled={!canSave || save.busy}
          onPress={() => void save.run()}
        >
          {order ? t("recurringSaveChanges") : t("recurringSave")}
        </Button>
      </Stack>
    </AppScreen>
  );
}

/** A recurring payment: whom it pays, how much and how often, its runs, and pausing or deleting it. */
export function RecurringPaymentScreen() {
  const { t } = useTranslation();
  const route = useRoute("recurringPayment");
  const orders = useAtomValue(recurringPaymentOrdersAtom);
  const order = useRouteItem("recurringPayment", "id", orders, idOf);
  const { push } = useNavigate();
  if (route === null || order._tag === "NotFound")
    return (
      <Redirect
        href={routePath((route && upOf(route)) ?? { kind: "walletHistory" })}
      />
    );
  return (
    <AppScreen
      route={route}
      trailing={
        order._tag === "Found" ? (
          <IconButton
            icon="Pencil"
            size="sm"
            accessibilityLabel={t("edit")}
            testID="recurring-edit"
            onPress={() =>
              push({ kind: "recurringPaymentEdit", id: order.value.id })
            }
          />
        ) : null
      }
    >
      {order._tag === "Loading" ? (
        <LoadingState label={t("loading")} />
      ) : (
        <RecurringPaymentDetail order={order.value} />
      )}
    </AppScreen>
  );
}

function RecurringPaymentDetail({
  order,
}: {
  readonly order: RecurringPaymentOrder;
}) {
  const { lang, t } = useTranslation();
  const { displayCurrency, fiatRates, formatDisplayedAmountParts } =
    useDisplayAmounts();
  const { replace } = useNavigate();
  const {
    pendingRecurringPaymentDeleteId,
    requestDeleteRecurringPayment,
    setRecurringPaymentPaused,
  } = useRecurringPaymentsActions();
  const contacts = useContactSummaries();
  const formatDate = useDateFormat();
  const state = recurringOrderState(order);
  const pause = useSingleFlight(() =>
    setRecurringPaymentPaused(order, state !== "paused"),
  );
  const remove = useSingleFlight(async () => {
    if (await requestDeleteRecurringPayment(order))
      replace({ kind: "walletHistory" });
  });
  const lastRun = recurringLastRunLabel(order, t);
  const deleteArmed = pendingRecurringPaymentDeleteId === order.id;
  const amountText = formatRecurringAmountText(order.amount, {
    displayCurrency,
    fiatRates,
    formatSat: formatDisplayedAmountParts,
    lang,
  });
  return (
    <Stack gap="$lg" width="100%" maxWidth="$form" alignSelf="center">
      <Stack alignItems="center" gap="$sm">
        <ContactSummaryAvatar
          contact={contacts.get(order.contactId)}
          size="lg"
        />
        <Text variant="title" textAlign="center" numberOfLines={1}>
          {recurringRecipientLabel(order, contacts)}
        </Text>
        <Row gap="$sm" alignItems="center">
          <Text variant="label" color="$colorMuted">
            {describeRecurringInterval(order.schedule.interval, t)}
          </Text>
          <Pill
            size="sm"
            tone={state === "active" ? "accent" : "neutral"}
            label={
              state === "paused"
                ? t("recurringStatusPaused")
                : t("recurringStatusActive")
            }
          />
        </Row>
      </Stack>
      <UnitCyclePressable testID="recurring-detail-amount">
        <Amount
          value={amountText}
          caption={
            isConverted(order.amount, displayCurrency)
              ? t("recurringAmountFixed").replace(
                  "{amount}",
                  formatFixedRecurringAmountText(order.amount, lang),
                )
              : undefined
          }
          size="md"
        />
      </UnitCyclePressable>
      <Stack gap="$none">
        {order.note ? (
          <ListRow title={t("paymentNoteLabel")} value={order.note} />
        ) : null}
        {state === "active" ? (
          <ListRow
            title={t("recurringNextRun")}
            value={formatDate(order.schedule.nextDueAtSec)}
          />
        ) : null}
        {order.lastRunAtSec !== null ? (
          <ListRow
            title={t("recurringLastRun")}
            value={`${formatTimeAgo(order.lastRunAtSec, lang)}${lastRun ? ` · ${lastRun}` : ""}`}
          />
        ) : null}
        <ListRow
          title={t("recurringRunsCount")}
          testID="recurring-runs-count"
          value={String(order.schedule.runCount)}
        />
        <ListRow
          title={t("recurringMintLabel")}
          value={formatMintHost(order.mintUrl)}
        />
      </Stack>
      <Stack gap="$sm">
        <Button
          variant="secondary"
          icon={state === "paused" ? "Play" : "Pause"}
          testID="recurring-pause"
          disabled={pause.busy}
          onPress={() => void pause.run()}
        >
          {state === "paused" ? t("recurringResume") : t("recurringPause")}
        </Button>
        <Button
          variant={deleteArmed ? "danger" : "secondary"}
          icon="Trash2"
          testID="recurring-delete"
          disabled={remove.busy}
          onPress={() => void remove.run()}
        >
          {deleteArmed ? t("deleteArmedHint") : t("delete")}
        </Button>
      </Stack>
      {deleteArmed && order.rail === "cashu" ? (
        <Text variant="caption" color="$colorMuted">
          {t("recurringDeletePreparedStillSent")}
        </Text>
      ) : null}
      <Text variant="caption" color="$colorMuted">
        {t("recurringOnlyWhileOpen")}
      </Text>
    </Stack>
  );
}
