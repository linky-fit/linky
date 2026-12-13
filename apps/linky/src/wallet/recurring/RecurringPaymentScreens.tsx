import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import * as ra from "@linky-fit/linky-core/lib/recurringAmount";
import * as rd from "@linky-fit/linky-core/lib/recurringPaymentDisplay";
import * as cs from "@linky-fit/linky-core/react/contacts/useContactSummaries";
import { useLinkyContact } from "@linky-fit/linky-core/react/contacts/useLinkyContact";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useAmountInputKeypad } from "@linky-fit/linky-core/react/wallet/useAmountInputKeypad";
import { recurringRecipientLabel } from "@linky-fit/linky-core/react/wallet/useRecurringPaymentOrders";
import * as rpa from "@linky-fit/linky-core/react/wallet/useRecurringPaymentsActions";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { walletOpRunningAtom } from "@linky-fit/linky-core/state/wallet/opQueue";
import {
  recurringPaymentOrdersAtom,
  recurringPaymentPrefillAtom,
} from "@linky-fit/linky-core/state/wallet/recurring";
import {
  formatTimeAgo,
  normalizeLocale,
} from "@linky-fit/linky-core/utils/formatting";
import { formatMintHost } from "@linky-fit/linky-core/utils/mint";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import * as rp from "@linky-fit/recurring-payment";
import * as UI from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { readClipboardText } from "../../contacts/clipboard";
import { AppScreen } from "../../navigation/AppScreen";
import { useNavigate, useRoute, useRouteItem } from "../../navigation/navigate";
import { routePath, upOf } from "../../navigation/routes";
import { AmountKeypad } from "../AmountKeypad";
import { UnitCyclePressable } from "../DisplayAmount";
import { PaymentNoteInput } from "../PaymentNoteInput";
import { useSingleFlight } from "../useSingleFlight";

type Freq = Extract<rp.RecurringIntervalUnit, "day" | "week" | "month">;

const FREQS: ReadonlyArray<readonly [Freq, I18nKey]> = [
  ["day", "recurringPresetDaily"],
  ["week", "recurringPresetWeekly"],
  ["month", "recurringPresetMonthly"],
];
const RAW = {
  autoCapitalize: "none",
  autoCorrect: false,
  spellCheck: false,
} as const;
const isFreq = (u: rp.RecurringIntervalUnit): u is Freq =>
  u === "day" || u === "week" || u === "month";
const idOf = (o: rp.RecurringPaymentOrder) => o.id;
const useMainMint = () => useAtomValue(platformAtom).config.mainMintUrl;
const cap = (s: string) => (
  <UI.Text variant="caption" color="$colorMuted">
    {s}
  </UI.Text>
);

const useDateFmt = () => {
  const { lang } = useTranslation();
  const fmt = useMemo(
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
  return (sec: number) => fmt.format(new Date(sec * 1000));
};

export function ContactSummaryAvatar(p: {
  readonly contact: cs.ContactSummary | undefined;
  readonly size?: UI.AvatarSize;
}) {
  const pics = useNostrPictureByNpub();
  const npub = p.contact?.npub ?? null;
  return (
    <UI.Avatar
      name={p.contact?.name ?? ""}
      uri={contactPictureUrl(npub, pics) ?? undefined}
      icon={npub ? undefined : "Zap"}
      size={p.size}
    />
  );
}

function ContactPicker(p: {
  readonly contacts: ReadonlyArray<cs.ContactSummary>;
  readonly linky: cs.ContactSummary;
  readonly onPick: (c: cs.ContactSummary) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const q = search.trim().toLowerCase();
  const shown = p.contacts
    .filter(
      (c) =>
        c.id !== p.linky.id &&
        (!q ||
          [c.name, c.lnAddress, c.npub].some((v) =>
            v?.toLowerCase().includes(q),
          )),
    )
    .sort((a, b) =>
      cs.contactSummaryLabel(a).localeCompare(cs.contactSummaryLabel(b)),
    );
  return (
    <UI.Stack gap="$md">
      <UI.TextField
        label={t("recurringChooseContact")}
        value={search}
        onChangeText={setSearch}
        placeholder={t("contactsSearchPlaceholder")}
        {...RAW}
      />
      {!q && (
        <UI.ListRow
          testID="recurring-picker-linky"
          leading={<ContactSummaryAvatar contact={p.linky} />}
          title={cs.contactSummaryLabel(p.linky)}
          description={t("supportLinkyPickerHint")}
          onPress={() => p.onPick(p.linky)}
        />
      )}
      {shown.length === 0 ? (
        q ? (
          <UI.EmptyState title={t("recurringNoPayableContacts")} />
        ) : null
      ) : (
        <UI.Stack gap="$xs">
          {shown.map((c) => (
            <UI.ListRow
              key={c.id}
              testID="recurring-picker-contact"
              leading={<ContactSummaryAvatar contact={c} />}
              title={cs.contactSummaryLabel(c)}
              description={c.name && c.lnAddress ? c.lnAddress : undefined}
              onPress={() => p.onPick(c)}
            />
          ))}
        </UI.Stack>
      )}
    </UI.Stack>
  );
}

export function RecurringPaymentNewScreen() {
  const route = useRoute("recurringPaymentNew");
  const [prefill, setPrefill] = useAtom(recurringPaymentPrefillAtom);
  const [initialPrefill] = useState(prefill);
  useEffect(() => setPrefill(null), [setPrefill]);
  return route ? (
    <AppScreen route={route}>
      <RecurringPaymentForm prefill={initialPrefill} order={null} />
    </AppScreen>
  ) : null;
}

export function RecurringPaymentEditScreen() {
  const { t } = useTranslation();
  const route = useRoute("recurringPaymentEdit");
  const order = useRouteItem(
    "recurringPaymentEdit",
    "id",
    useAtomValue(recurringPaymentOrdersAtom),
    idOf,
  );
  if (route === null || order._tag === "NotFound")
    return (
      <Redirect
        href={routePath((route && upOf(route)) ?? { kind: "walletHistory" })}
      />
    );
  return (
    <AppScreen route={route}>
      {order._tag === "Loading" ? (
        <UI.LoadingState label={t("loading")} />
      ) : (
        <RecurringPaymentForm
          key={order.value.id}
          order={order.value}
          prefill={null}
        />
      )}
    </AppScreen>
  );
}

function RecurringPaymentForm({
  order,
  prefill,
}: {
  readonly order: rp.RecurringPaymentOrder | null;
  readonly prefill: {
    readonly amountSat: number | null;
    readonly contactId: string;
  } | null;
}) {
  const { t } = useTranslation();
  const displayAmounts = useDisplayAmounts();
  const { displayCurrency, fiatRates } = displayAmounts;
  const { replace } = useNavigate();
  const walletBusy = useAtomValue(walletOpRunningAtom);
  const mainMint = useMainMint();
  const { createRecurringPayment, updateRecurringPayment } =
    rpa.useRecurringPaymentsActions(mainMint);
  const defaultMint = rpa.useRecurringMintUrl(mainMint);
  const contacts = cs.useContactSummaries();
  const linky = useLinkyContact();
  const fmtDate = useDateFmt();

  // Capture initial values once so rate/order updates do not overwrite what the user is typing.
  const [init] = useState<{
    readonly amountSat: string;
    readonly displayVal: string | null;
    readonly contactId: string;
    readonly firstRun: string | null;
    readonly freq: Freq;
    readonly note: string;
    readonly repeats: boolean;
  }>(() => {
    if (!order)
      return {
        amountSat: prefill?.amountSat == null ? "" : String(prefill.amountSat),
        displayVal: null,
        contactId: prefill?.contactId ?? "",
        firstRun: null,
        freq: "month",
        note: "",
        repeats: prefill !== null && prefill.amountSat !== null,
      };
    const sat = rp.recurringAmountSat(order.amount, fiatRates);
    return {
      amountSat: sat === null ? "" : String(sat),
      displayVal:
        rp.isFiatRecurringAmount(order.amount) &&
        order.amount.unit === displayCurrency
          ? String(rp.recurringFiatValue(order.amount))
          : null,
      contactId: order.contactId,
      firstRun: rd.epochToDateTimeLocal(order.schedule.nextDueAtSec),
      freq: isFreq(order.schedule.interval.unit)
        ? order.schedule.interval.unit
        : "month",
      note: order.note ?? "",
      repeats: false,
    };
  });

  const [contactId, setContactId] = useState(init.contactId);
  const [savingLinky, setSavingLinky] = useState<string | null>(null);
  const [amount, setAmount] = useState(init.amountSat);
  const [note, setNote] = useState(init.note);
  const [frequency, setFrequency] = useState<Freq>(init.freq);
  const [firstRunText, setFirstRunText] = useState<string | null>(
    init.firstRun,
  );
  const [error, setError] = useState<string | null>(null);
  const amountInput = useAmountInputKeypad({
    amount,
    displayAmounts,
    initialDisplayValue: init.displayVal,
    onAmountChange: setAmount,
    readClipboardText,
  });

  const contact = contactId ? contacts.get(contactId) : undefined;
  const interval: rp.RecurringInterval = { unit: frequency, count: 1 };
  const tz = rp.currentTimeZone();
  const [openedAt] = useState(nowSeconds);
  const defFirst = init.repeats
    ? rp.recurringDueAt(openedAt, interval, 1, tz)
    : rd.nextFullHourSec(openedAt);
  const firstRunSec =
    firstRunText === null ? defFirst : rd.dateTimeLocalToEpoch(firstRunText);
  const earliest = Math.floor(nowSeconds() / 60) * 60;
  const inPast = firstRunSec !== null && firstRunSec < earliest;
  const secondRun =
    firstRunSec === null
      ? null
      : rp.recurringDueAt(firstRunSec, interval, 1, tz);

  const recurringAmount = ra.recurringAmountFromInput({
    amountSat: amount,
    displayCurrency,
    displayValue: amountInput.inputDisplayValue,
    fiatRates,
  });
  const saved = useRef(false);
  const save = useSingleFlight(async () => {
    if (!contact || saved.current) return;
    if (recurringAmount === null || firstRunSec === null)
      return setError(t("recurringInvalidForm"));
    if (inPast) return setError(t("recurringFirstRunInPast"));
    const input = {
      amount: recurringAmount,
      contactId: contact.id,
      firstDueAtSec: firstRunSec,
      interval,
      note: note.trim() || null,
    };
    const wrote = order
      ? await updateRecurringPayment(order, input)
      : await createRecurringPayment(input);
    if (!wrote) return setError(t("recurringInvalidForm"));
    saved.current = true;
    replace(
      order
        ? { kind: "recurringPayment", id: order.id }
        : { kind: "walletHistory" },
    );
  });

  if (!contact) {
    if (savingLinky !== null && savingLinky === contactId)
      return <UI.LoadingState label={t("loading")} />;
    return (
      <ContactPicker
        contacts={[...contacts.values()].filter(cs.isPayableContact)}
        linky={linky.contact}
        onPick={(picked) => {
          if (picked.id !== linky.contact.id) return setContactId(picked.id);
          const id = linky.ensure();
          if (id === null) return;
          if (!linky.saved) setSavingLinky(id);
          setContactId(id);
        }}
      />
    );
  }

  const canSave =
    recurringAmount !== null && firstRunSec !== null && !inPast && !walletBusy;
  return (
    <UI.Stack gap="$lg" width="100%" maxWidth="$form" alignSelf="center">
      <UI.Row gap="$md" alignItems="center">
        <ContactSummaryAvatar contact={contact} size="md" />
        <UI.Stack flex={1} gap="$xxs" alignItems="flex-start">
          <UI.Text
            variant="title"
            numberOfLines={1}
            testID="recurring-recipient-name"
          >
            {cs.contactSummaryLabel(contact)}
          </UI.Text>
          <UI.Button variant="ghost" size="sm" onPress={() => setContactId("")}>
            {t("recurringChangeRecipient")}
          </UI.Button>
        </UI.Stack>
      </UI.Row>
      <AmountKeypad
        amount={amount}
        input={amountInput}
        below={<PaymentNoteInput onChange={setNote} value={note} />}
      />
      <UI.Stack gap="$xs">
        <UI.Text variant="label">{t("recurringFrequencyLabel")}</UI.Text>
        <UI.SegmentedControl
          accessibilityLabel={t("recurringFrequencyLabel")}
          value={frequency}
          options={FREQS.map(([value, label]) => ({ value, label: t(label) }))}
          onValueChange={setFrequency}
        />
      </UI.Stack>
      <UI.DateTimeField
        label={order ? t("recurringNextRun") : t("recurringFirstRunLabel")}
        testID="recurring-first-run"
        confirmLabel={t("done")}
        min={rd.epochToDateTimeLocal(earliest)}
        value={firstRunText ?? rd.epochToDateTimeLocal(defFirst)}
        onChangeText={setFirstRunText}
        error={inPast ? t("recurringFirstRunInPast") : undefined}
        hint={
          secondRun === null
            ? t("recurringInvalidForm")
            : t("recurringSummaryNext").replace("{date}", fmtDate(secondRun))
        }
      />
      <UI.ListRow
        title={t("recurringMintLabel")}
        value={formatMintHost(order ? order.mintUrl : defaultMint)}
      />
      {error && <UI.Notice tone="danger" title={error} />}
      {cap(t("recurringOnlyWhileOpen"))}
      <UI.Button
        icon="Repeat"
        testID="recurring-save"
        loading={save.busy}
        disabled={!canSave || save.busy}
        onPress={() => void save.run()}
      >
        {order ? t("recurringSaveChanges") : t("recurringSave")}
      </UI.Button>
    </UI.Stack>
  );
}

export function RecurringPaymentScreen() {
  const { t } = useTranslation();
  const route = useRoute("recurringPayment");
  const order = useRouteItem(
    "recurringPayment",
    "id",
    useAtomValue(recurringPaymentOrdersAtom),
    idOf,
  );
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
          <UI.IconButton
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
        <UI.LoadingState label={t("loading")} />
      ) : (
        <RecurringPaymentDetail order={order.value} />
      )}
    </AppScreen>
  );
}

function RecurringPaymentDetail({
  order,
}: {
  readonly order: rp.RecurringPaymentOrder;
}) {
  const { lang, t } = useTranslation();
  const { displayCurrency, fiatRates, formatDisplayedAmountParts } =
    useDisplayAmounts();
  const { replace } = useNavigate();
  const {
    pendingRecurringPaymentDeleteId,
    requestDeleteRecurringPayment,
    setRecurringPaymentPaused,
  } = rpa.useRecurringPaymentsActions(useMainMint());
  const contacts = cs.useContactSummaries();
  const fmtDate = useDateFmt();
  const state = rp.recurringOrderState(order);
  const pause = useSingleFlight(() =>
    setRecurringPaymentPaused(order, state !== "paused"),
  );
  const remove = useSingleFlight(async () => {
    if (await requestDeleteRecurringPayment(order))
      replace({ kind: "walletHistory" });
  });
  const lastRun = rd.recurringLastRunLabel(order, t);
  const armed = pendingRecurringPaymentDeleteId === order.id;
  const amountText = ra.formatRecurringAmountText(order.amount, {
    displayCurrency,
    fiatRates,
    formatSat: formatDisplayedAmountParts,
    lang,
  });
  const rows: ReadonlyArray<readonly [boolean, I18nKey, string, string?]> = [
    [Boolean(order.note), "paymentNoteLabel", order.note ?? ""],
    [
      state === "active",
      "recurringNextRun",
      fmtDate(order.schedule.nextDueAtSec),
    ],
    [
      order.lastRunAtSec !== null,
      "recurringLastRun",
      `${formatTimeAgo(order.lastRunAtSec ?? 0, lang)}${lastRun ? ` · ${lastRun}` : ""}`,
    ],
    [
      true,
      "recurringRunsCount",
      String(order.schedule.runCount),
      "recurring-runs-count",
    ],
    [true, "recurringMintLabel", formatMintHost(order.mintUrl)],
  ];
  return (
    <UI.Stack gap="$lg" width="100%" maxWidth="$form" alignSelf="center">
      <UI.Stack alignItems="center" gap="$sm">
        <ContactSummaryAvatar
          contact={contacts.get(order.contactId)}
          size="lg"
        />
        <UI.Text variant="title" textAlign="center" numberOfLines={1}>
          {recurringRecipientLabel(order, contacts)}
        </UI.Text>
        <UI.Row gap="$sm" alignItems="center">
          <UI.Text variant="label" color="$colorMuted">
            {rd.describeRecurringInterval(order.schedule.interval, t)}
          </UI.Text>
          <UI.Pill
            size="sm"
            tone={state === "active" ? "accent" : "neutral"}
            label={t(
              state === "paused"
                ? "recurringStatusPaused"
                : "recurringStatusActive",
            )}
          />
        </UI.Row>
      </UI.Stack>
      <UnitCyclePressable testID="recurring-detail-amount">
        <UI.Amount value={amountText} size="md" />
      </UnitCyclePressable>
      <UI.Stack gap="$none">
        {rows.map(([show, k, v, id]) =>
          show ? (
            <UI.ListRow key={k} title={t(k)} value={v} testID={id} />
          ) : null,
        )}
      </UI.Stack>
      <UI.Stack gap="$sm">
        <UI.Button
          variant="secondary"
          icon={state === "paused" ? "Play" : "Pause"}
          testID="recurring-pause"
          disabled={pause.busy}
          onPress={() => void pause.run()}
        >
          {t(state === "paused" ? "recurringResume" : "recurringPause")}
        </UI.Button>
        <UI.Button
          variant={armed ? "danger" : "secondary"}
          icon="Trash2"
          testID="recurring-delete"
          disabled={remove.busy}
          onPress={() => void remove.run()}
        >
          {t(armed ? "deleteArmedHint" : "delete")}
        </UI.Button>
      </UI.Stack>
      {armed &&
        order.rail === "cashu" &&
        cap(t("recurringDeletePreparedStillSent"))}
      {cap(t("recurringOnlyWhileOpen"))}
    </UI.Stack>
  );
}
