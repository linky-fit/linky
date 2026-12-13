import { useAtom, useAtomValue as useV } from "@linky-fit/linkstr-react";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/contacts";
import * as LW from "@linky-fit/linky-core/lib/wallet";
import * as RC from "@linky-fit/linky-core/react/contacts";
import * as RM from "@linky-fit/linky-core/react/misc";
import * as RW from "@linky-fit/linky-core/react/wallet";
import { platformAtom } from "@linky-fit/linky-core/state/session";
import * as SW from "@linky-fit/linky-core/state/wallet";
import * as U from "@linky-fit/linky-core/utils";
import * as rp from "@linky-fit/recurring-payment";
import * as UI from "@linky-fit/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { readClipboardText } from "../../contacts/helpers";
import { AppScreen } from "../../navigation/AppScreen";
import * as Nav from "../../navigation/navigate";
import * as H from "../hooks";
import { AmountKeypad, PaymentNoteInput, UnitCyclePressable } from "../screens";
type Freq = Extract<rp.RecurringIntervalUnit, "day" | "week" | "month">;
const FREQS: ReadonlyArray<readonly [Freq, I18nKey]> = [
  ["day", "recurringPresetDaily"],
  ["week", "recurringPresetWeekly"],
  ["month", "recurringPresetMonthly"],
];
const R_HIST = { kind: "walletHistory" } as const;
const FORM_P = {
  gap: "$lg",
  width: "100%",
  maxWidth: "$form",
  alignSelf: "center",
} as const;
const isFreq = (u: rp.RecurringIntervalUnit): u is Freq =>
  u === "day" || u === "week" || u === "month";
const idOf = (o: rp.RecurringPaymentOrder) => o.id;
const useMainMint = () => useV(platformAtom).config.mainMintUrl;
const useDateFmt = () => {
  const { lang } = RM.useTranslation();
  const fmt = useMemo(
    () =>
      new Intl.DateTimeFormat(U.normalizeLocale(lang), {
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
  readonly contact: RC.ContactSummary | undefined;
  readonly size?: UI.AvatarSize;
}) {
  const npub = p.contact?.npub ?? null;
  return (
    <UI.Avatar
      name={p.contact?.name ?? ""}
      uri={contactPictureUrl(npub, RC.useNostrPictureByNpub()) ?? undefined}
      icon={npub ? undefined : "Zap"}
      size={p.size}
    />
  );
}
function ContactPicker(p: {
  contacts: ReadonlyArray<RC.ContactSummary>;
  linky: RC.ContactSummary;
  onPick: (c: RC.ContactSummary) => void;
}) {
  const { t } = RM.useTranslation();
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
      RC.contactSummaryLabel(a).localeCompare(RC.contactSummaryLabel(b)),
    );
  const rowOf = (c: RC.ContactSummary, testID: string, description?: string) =>
    H.lr(RC.contactSummaryLabel(c), {
      key: c.id,
      testID,
      leading: <ContactSummaryAvatar contact={c} />,
      description,
      onPress: () => p.onPick(c),
    });
  return H.col(
    "$md",
    H.field(t("recurringChooseContact"), search, setSearch, {
      placeholder: t("contactsSearchPlaceholder"),
      ...H.RAW,
    }),
    !q && rowOf(p.linky, "recurring-picker-linky", t("supportLinkyPickerHint")),
    shown.length === 0
      ? q
        ? H.empty(t("recurringNoPayableContacts"))
        : null
      : H.col(
          "$xs",
          ...shown.map((c) =>
            rowOf(
              c,
              "recurring-picker-contact",
              c.name && c.lnAddress ? c.lnAddress : undefined,
            ),
          ),
        ),
  );
}
export function RecurringPaymentNewScreen() {
  const route = Nav.useRoute("recurringPaymentNew");
  const [prefill, setPrefill] = useAtom(SW.recurringPaymentPrefillAtom);
  const [init] = useState(prefill);
  useEffect(() => setPrefill(null), [setPrefill]);
  return route ? (
    <AppScreen route={route}>
      <RecurringPaymentForm prefill={init} order={null} />
    </AppScreen>
  ) : null;
}
export function RecurringPaymentEditScreen() {
  const { t } = RM.useTranslation();
  const route = Nav.useRoute("recurringPaymentEdit");
  const ord = Nav.useRouteItem(
    "recurringPaymentEdit",
    "id",
    useV(SW.recurringPaymentOrdersAtom),
    idOf,
  );
  return H.itemScreen(
    route,
    R_HIST,
    ord._tag === "NotFound",
    ord._tag === "Found" ? (
      <RecurringPaymentForm
        key={ord.value.id}
        order={ord.value}
        prefill={null}
      />
    ) : null,
    t("loading"),
  );
}
function RecurringPaymentForm({
  order,
  prefill,
}: {
  order: rp.RecurringPaymentOrder | null;
  prefill: { amountSat: number | null; contactId: string } | null;
}) {
  const { t } = RM.useTranslation();
  const da = RM.useDisplayAmounts();
  const { displayCurrency, fiatRates } = da;
  const { replace } = Nav.useNavigate();
  const walletBusy = useV(SW.walletOpRunningAtom);
  const mainMint = useMainMint();
  const { createRecurringPayment, updateRecurringPayment } =
    RW.useRecurringPaymentsActions(mainMint);
  const defaultMint = RW.useRecurringMintUrl(mainMint);
  const contacts = RC.useContactSummaries();
  const linky = RC.useLinkyContact();
  const fmtDate = useDateFmt();
  // Capture initial values once so rate/order updates do not overwrite what the user is typing.
  const [init] = useState<{
    amountSat: string;
    displayVal: string | null;
    contactId: string;
    firstRun: string | null;
    freq: Freq;
    note: string;
    repeats: boolean;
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
      firstRun: LW.epochToDateTimeLocal(order.schedule.nextDueAtSec),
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
  const amountInput = RW.useAmountInputKeypad({
    amount,
    displayAmounts: da,
    initialDisplayValue: init.displayVal,
    onAmountChange: setAmount,
    readClipboardText,
  });
  const contact = contactId ? contacts.get(contactId) : undefined;
  const interval: rp.RecurringInterval = { unit: frequency, count: 1 };
  const tz = rp.currentTimeZone();
  const [openedAt] = useState(U.nowSeconds);
  const defFirst = init.repeats
    ? rp.recurringDueAt(openedAt, interval, 1, tz)
    : LW.nextFullHourSec(openedAt);
  const firstRunSec =
    firstRunText === null ? defFirst : LW.dateTimeLocalToEpoch(firstRunText);
  const earliest = Math.floor(U.nowSeconds() / 60) * 60;
  const inPast = firstRunSec !== null && firstRunSec < earliest;
  const secondRun =
    firstRunSec === null
      ? null
      : rp.recurringDueAt(firstRunSec, interval, 1, tz);
  const recurringAmount = LW.recurringAmountFromInput({
    amountSat: amount,
    displayCurrency,
    displayValue: amountInput.inputDisplayValue,
    fiatRates,
  });
  const saved = useRef(false);
  const save = H.useSingleFlight(async () => {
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
    const ok = order
      ? await updateRecurringPayment(order, input)
      : await createRecurringPayment(input);
    if (!ok) return setError(t("recurringInvalidForm"));
    saved.current = true;
    replace(order ? { kind: "recurringPayment", id: order.id } : R_HIST);
  });
  if (!contact)
    return savingLinky !== null && savingLinky === contactId ? (
      H.loading(t("loading"))
    ) : (
      <ContactPicker
        contacts={[...contacts.values()].filter(RC.isPayableContact)}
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
  const canSave =
    recurringAmount !== null && firstRunSec !== null && !inPast && !walletBusy;
  return H.col(
    FORM_P,
    H.row(
      { gap: "$md", alignItems: "center" },
      <ContactSummaryAvatar contact={contact} size="md" />,
      H.col(
        { flex: 1, gap: "$xxs", alignItems: "flex-start" },
        H.txt(RC.contactSummaryLabel(contact), {
          variant: "title",
          numberOfLines: 1,
          testID: "recurring-recipient-name",
        }),
        H.gbtn(t("recurringChangeRecipient"), () => setContactId("")),
      ),
    ),
    <AmountKeypad
      amount={amount}
      input={amountInput}
      below={<PaymentNoteInput onChange={setNote} value={note} />}
    />,
    H.col(
      "$xs",
      H.txt(t("recurringFrequencyLabel"), { variant: "label" }),
      <UI.SegmentedControl
        accessibilityLabel={t("recurringFrequencyLabel")}
        value={frequency}
        options={FREQS.map(([value, label]) => ({ value, label: t(label) }))}
        onValueChange={setFrequency}
      />,
    ),
    <UI.DateTimeField
      label={t(order ? "recurringNextRun" : "recurringFirstRunLabel")}
      testID="recurring-first-run"
      confirmLabel={t("done")}
      min={LW.epochToDateTimeLocal(earliest)}
      value={firstRunText ?? LW.epochToDateTimeLocal(defFirst)}
      onChangeText={setFirstRunText}
      error={inPast ? t("recurringFirstRunInPast") : undefined}
      hint={
        secondRun === null
          ? t("recurringInvalidForm")
          : H.sub(t("recurringSummaryNext"), fmtDate(secondRun))
      }
    />,
    H.kv(
      t("recurringMintLabel"),
      U.formatMintHost(order ? order.mintUrl : defaultMint),
    ),
    error && H.notice(error),
    H.cap(t("recurringOnlyWhileOpen")),
    H.btn(t(order ? "recurringSaveChanges" : "recurringSave"), save.run, {
      icon: "Repeat",
      testID: "recurring-save",
      loading: save.busy,
      disabled: !canSave || save.busy,
    }),
  );
}
export function RecurringPaymentScreen() {
  const { t } = RM.useTranslation();
  const route = Nav.useRoute("recurringPayment");
  const ord = Nav.useRouteItem(
    "recurringPayment",
    "id",
    useV(SW.recurringPaymentOrdersAtom),
    idOf,
  );
  const { push } = Nav.useNavigate();
  return H.itemScreen(
    route,
    R_HIST,
    ord._tag === "NotFound",
    ord._tag === "Found" ? <RecurringPaymentDetail order={ord.value} /> : null,
    t("loading"),
    {
      trailing:
        ord._tag === "Found"
          ? H.ibtn(
              "Pencil",
              t("edit"),
              () => push({ kind: "recurringPaymentEdit", id: ord.value.id }),
              { size: "sm", testID: "recurring-edit" },
            )
          : null,
    },
  );
}
function RecurringPaymentDetail({
  order,
}: {
  order: rp.RecurringPaymentOrder;
}) {
  const { lang, t } = RM.useTranslation();
  const { displayCurrency, fiatRates, formatDisplayedAmountParts } =
    RM.useDisplayAmounts();
  const { replace } = Nav.useNavigate();
  const {
    pendingRecurringPaymentDeleteId,
    requestDeleteRecurringPayment,
    setRecurringPaymentPaused,
  } = RW.useRecurringPaymentsActions(useMainMint());
  const contacts = RC.useContactSummaries();
  const fmtDate = useDateFmt();
  const state = rp.recurringOrderState(order);
  const paused = state === "paused";
  const pause = H.useSingleFlight(() =>
    setRecurringPaymentPaused(order, !paused),
  );
  const remove = H.useSingleFlight(async () => {
    if (await requestDeleteRecurringPayment(order)) replace(R_HIST);
  });
  const lastRun = LW.recurringLastRunLabel(order, t);
  const armed = pendingRecurringPaymentDeleteId === order.id;
  const amountText = LW.formatRecurringAmountText(order.amount, {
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
      `${U.formatTimeAgo(order.lastRunAtSec ?? 0, lang)}${lastRun ? ` · ${lastRun}` : ""}`,
    ],
    [
      true,
      "recurringRunsCount",
      String(order.schedule.runCount),
      "recurring-runs-count",
    ],
    [true, "recurringMintLabel", U.formatMintHost(order.mintUrl)],
  ];
  return H.col(
    FORM_P,
    H.col(
      { alignItems: "center", gap: "$sm" },
      <ContactSummaryAvatar
        contact={contacts.get(order.contactId)}
        size="lg"
      />,
      H.txt(RW.recurringRecipientLabel(order, contacts), {
        variant: "title",
        textAlign: "center",
        numberOfLines: 1,
      }),
      H.row(
        { gap: "$sm", alignItems: "center" },
        H.muted(LW.describeRecurringInterval(order.schedule.interval, t), {
          variant: "label",
        }),
        H.pill(
          t(paused ? "recurringStatusPaused" : "recurringStatusActive"),
          state === "active" ? "accent" : "neutral",
        ),
      ),
    ),
    <UnitCyclePressable testID="recurring-detail-amount">
      <UI.Amount value={amountText} size="md" />
    </UnitCyclePressable>,
    H.col(
      "$none",
      ...rows.map(([show, k, v, id]) => (show ? H.kv(t(k), v, id) : null)),
    ),
    H.col(
      "$sm",
      H.sbtn(t(paused ? "recurringResume" : "recurringPause"), pause.run, {
        icon: paused ? "Play" : "Pause",
        testID: "recurring-pause",
        disabled: pause.busy,
      }),
      H.btn(t(armed ? "deleteArmedHint" : "delete"), remove.run, {
        variant: armed ? "danger" : "secondary",
        icon: "Trash2",
        testID: "recurring-delete",
        disabled: remove.busy,
      }),
    ),
    armed &&
      order.rail === "cashu" &&
      H.cap(t("recurringDeletePreparedStillSent")),
    H.cap(t("recurringOnlyWhileOpen")),
  );
}
