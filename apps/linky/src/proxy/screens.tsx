import { parsePubkey } from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import type { I18nKey, Translate } from "@linky-fit/linky-core/i18n/index";
import * as LW from "@linky-fit/linky-core/lib/wallet";
import * as LC from "@linky-fit/linky-core/lib/chat";
import * as LCon from "@linky-fit/linky-core/lib/contacts";
import * as RC from "@linky-fit/linky-core/react/contacts";
import * as RM from "@linky-fit/linky-core/react/misc";
import * as RMsg from "@linky-fit/linky-core/react/messages";
import { useProfileStatusEditor } from "@linky-fit/linky-core/react/profile";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts";
import * as Msg from "@linky-fit/linky-core/state/messages";
import * as Sess from "@linky-fit/linky-core/state/session";
import { scanCommandsAtom } from "@linky-fit/linky-core/state/shell";
import * as SW from "@linky-fit/linky-core/state/wallet";
import * as U from "@linky-fit/linky-core/utils";
import * as PP from "@linky-fit/proxy-payment";
import * as UI from "@linky-fit/ui";
import * as React from "react";
import { useChatActions } from "../chat/useChatActions";
import { useCopyText } from "../contacts/helpers";
import { PrivateFileBubble, PrivateImageBubble } from "../files/AttachmentUi";
import { usePickFiles } from "../files/usePickFiles";
import { openOfferIdAtom } from "./hooks";
import { AppScreen } from "../navigation/AppScreen";
import * as Nav from "../navigation/navigate";
import { bankPaymentOfferStorage as store } from "../platform/storage";
import * as Spd from "../platform/files";
import type { StagedFile } from "../platform/platformShared";
import { useNotificationsSwitch } from "../push/pushPlatform";
import { ScanButton } from "../scan/ScanSheet";
import * as H from "../wallet/hooks";
import { DisplayAmount } from "../wallet/screens";
const useV = LR.useAtomValue;
const useNowSec = (on: boolean) => Math.floor(H.useTick(on) / 1_000);
type OfferStatus = PP.BankOfferStatus | "queued";
const SHEET_P = {
  gap: "$lg",
  width: "100%",
  maxWidth: "$sheetWidth",
  alignSelf: "center",
} as const;
const sheet = (...c: React.ReactNode[]) => H.col(SHEET_P, ...c);
const hd = (s: string) =>
  H.txt(s, { variant: "heading", role: "heading", textAlign: "center" });
const mc = (s: string) => H.muted(s, { textAlign: "center" });
const errEl = (e: string | null) => (e ? H.notice(e) : null);
const pillBox = (
  label: string,
  tone?: UI.PillProps["tone"],
  w?: H.StackP["minWidth"],
) => H.col({ minWidth: w }, H.pill(label, tone));
const confirmDlg = (
  open: boolean,
  off: () => void,
  title: string,
  description: string,
  ok: string,
  no: string,
  onOk: () => void,
  danger?: boolean,
  tid?: string,
) =>
  H.dlg({
    open,
    off,
    title,
    description,
    actions: (
      <>
        {H.btn(ok, onOk, {
          variant: danger ? "danger" : "primary",
          testID: tid,
        })}
        {H.sbtn(no, off)}
      </>
    ),
  });
const spdRows = (
  rows: ReadonlyArray<{ key: string; label: string; value: string }>,
  t: Translate,
  testID?: string,
  onCopy?: (v: string) => void,
) =>
  H.col(
    { gap: "$xs", testID },
    ...rows.map((r) =>
      H.lr(r.label, {
        key: r.key,
        testID: "bank-payment-row",
        value: onCopy ? undefined : r.value,
        trailing:
          onCopy &&
          H.gbtn(r.value, () => onCopy(r.value), {
            icon: "Copy",
            tooltip: t("copy"),
          }),
      }),
    ),
  );
const DESC_KEYS: Partial<
  Record<PP.BankOfferStatus, I18nKey | readonly [I18nKey, I18nKey]>
> = {
  accepted: [
    "bankPaymentOfferDescriptionAccepted",
    "bankPaymentOfferDescriptionAcceptedIncoming",
  ],
  accepted_by_other: "bankPaymentOfferAcceptedByOther",
  bank_paid: [
    "bankPaymentOfferDescriptionBankPaid",
    "bankPaymentOfferDescriptionBankPaidIncoming",
  ],
  declined: "bankPaymentOfferDescriptionDeclined",
  offered: "bankPaymentOfferDescriptionOffered",
};
const NOTICE_KEYS: Record<LC.BankPaymentOfferPeerNotice, I18nKey> = {
  accepted_by_other: "bankPaymentOfferAcceptedByOther",
  backup_recipient: "bankPaymentOfferBackupRecipient",
};
export interface BankOfferCardProps {
  readonly info: PP.BankPaymentOfferInfo;
  readonly isOut: boolean;
  readonly createdAtSec: number;
  readonly peerNotice: LC.BankPaymentOfferPeerNotice | null;
  readonly canOpenDetails: boolean;
  readonly canSettle: boolean;
  readonly settleDisabled: boolean;
  readonly formatDisplayedAmountText: (amountSat: number) => string;
  readonly t: Translate;
  readonly onOpenDetails: () => void;
  readonly onSettle: () => Promise<void>;
}
export function BankOfferCard(p: BankOfferCardProps) {
  const { info, isOut, t } = p;
  const timed = PP.hasBankPaymentOfferTimedPhase(info.status);
  const nowSec = useNowSec(timed);
  const settle = H.useSingleFlight(p.onSettle);
  const unmatched = LW.getUnmatchedBankPaymentOfferStatus(info);
  const status = unmatched ?? info.status;
  const amt = info.amountSat
    ? p.formatDisplayedAmountText(info.amountSat)
    : info.amountText;
  const raw = DESC_KEYS[status];
  const dk =
    typeof raw === "string" || !raw ? (raw ?? null) : raw[isOut ? 0 : 1];
  const start = info.statusUpdatedAtSec ?? p.createdAtSec;
  const rem =
    timed && start > 0
      ? start + PP.BANK_PAYMENT_OFFER_PHASE_TTL_SEC - nowSec
      : null;
  const cid = (s: string) => `chat-bank-payment-offer-${s}`;
  const notes = [
    dk && H.sub(t(dk), amt),
    p.peerNotice && t(NOTICE_KEYS[p.peerNotice]),
  ].filter(Boolean);
  return (
    <UI.Stack
      testID={cid("card")}
      data-status={status}
      gap="$sm"
      minWidth="$qr"
    >
      {H.rowB(
        "$sm",
        H.txt(t("bankPaymentOfferTitle"), { eyebrow: true }),
        H.pill(
          LW.getBankPaymentOfferStatusLabel(status, !isOut, t),
          LW.bankPaymentOfferStatusTones[status],
        ),
      )}
      {!unmatched && <UI.Amount size="md" value={amt} />}
      {!unmatched &&
        info.currency !== null &&
        H.row(
          "$none",
          H.pill(info.currency, undefined, { testID: cid("currency") }),
        )}
      {notes.map((line, key) => H.cap(line, { key }))}
      {rem !== null &&
        H.txt(LW.formatRemainingTime(rem, t), {
          variant: "caption",
          bold: true,
          color: "$colorSubtle",
        })}
      {p.canOpenDetails &&
        !PP.isTerminalBankPaymentOfferStatus(info.status) &&
        H.col(
          "$sm",
          H.btn(t("details"), p.onOpenDetails, {
            icon: "Info",
            variant: p.canSettle ? "secondary" : "primary",
            testID: cid("details"),
          }),
          p.canSettle &&
            H.btn(t("bankPaymentOfferMarkDone"), settle.run, {
              icon: "Check",
              loading: settle.busy,
              disabled: p.settleDisabled || settle.busy,
              testID: cid("settle"),
            }),
        )}
    </UI.Stack>
  );
}
const CC_LABELS: Record<LCon.ProfileStatusCurrency, I18nKey> = {
  BRL: "proxyPaymentsProvideBrl",
  CZK: "proxyPaymentsProvideCzk",
  EUR: "proxyPaymentsProvideEur",
};
const PROXY_ROUTE = { kind: "proxyPayments" } as const;
export function ProxyPaymentsScreen() {
  const scanRef = UI.useTourTarget("proxy-scan");
  const earnRef = UI.useTourTarget("proxy-earn");
  const { t } = RM.useTranslation();
  const { push } = Nav.useNavigate();
  const scan = useV(scanCommandsAtom);
  const nsec = useV(Sess.currentNsecAtom);
  const {
    profileStatusIsSaving: saving,
    selectedProfileStatusCurrencies: sel,
    toggleProfileStatusCurrency: tog,
  } = useProfileStatusEditor();
  const payers = RC.useProxyPaymentPayerContacts();
  const toast = RM.usePushToast();
  const notif = useNotificationsSwitch();
  const [pending, setPending] =
    React.useState<LCon.ProfileStatusCurrency | null>(null);
  const onToggle = (c: LCon.ProfileStatusCurrency) =>
    !sel.includes(c) && notif && !notif.enabled ? setPending(c) : void tog(c);
  const confirmNotif = async () => {
    const c = pending;
    setPending(null);
    if (!c || !notif) return;
    if (!(await notif.setEnabled(true)))
      return toast(t("proxyPaymentsNotificationsRequired"));
    await tog(c);
  };
  const groups = LCon.PROFILE_STATUS_CURRENCIES.flatMap((currency) => {
    const people = payers
      .filter(({ currencies }) => currencies.includes(currency))
      .map(({ contact, pictureUrl }) => ({
        name: (contact.name ?? "").trim(),
        uri: pictureUrl ?? undefined,
      }));
    return people.length ? [{ currency, people }] : [];
  });
  const tileP = {
    flex: 1,
    flexDirection: "column",
    paddingVertical: "$xl",
  } as const;
  return (
    <AppScreen route={PROXY_ROUTE} trailing={<ScanButton entryPoint="send" />}>
      {H.col(
        { ...SHEET_P, gap: "$xxxl" },
        H.col(
          "$sm",
          H.txt(t("proxyPaymentsHeroTitle"), {
            variant: "heading",
            role: "heading",
          }),
          H.muted(t("proxyPaymentsHeroBody")),
        ),
        H.row(
          "$sm",
          <UI.Button
            icon="ScanLine"
            {...tileP}
            onPress={() => void scan?.read().openWalletScan()}
            ref={scanRef}
          >
            {t("proxyPaymentsScanBankQr")}
          </UI.Button>,
          H.sbtn(
            t("proxyPaymentsEnterManually"),
            () => push({ kind: "bankPaymentNew" }),
            {
              icon: "PencilLine",
              ...tileP,
              testID: "proxy-enter-manually",
            },
          ),
        ),
        H.col(
          "$sm",
          H.txt(t("proxyPaymentsPayersTitle"), {
            variant: "title",
            role: "heading",
          }),
          !groups.length
            ? H.muted(t("proxyPaymentsPayersEmpty"))
            : groups.map(({ currency, people }) =>
                H.row(
                  {
                    key: currency,
                    alignItems: "center",
                    gap: "$sm",
                    testID: "proxy-payers-row",
                  },
                  pillBox(currency),
                  <UI.AvatarGroup people={people} />,
                  H.muted(people.map(({ name }) => name).join(", "), {
                    variant: "label",
                    numberOfLines: 1,
                    flexShrink: 1,
                  }),
                ),
              ),
        ),
        <UI.Divider />,
        <UI.Stack gap="$sm" ref={earnRef}>
          {H.txt(t("proxyPaymentsEarnTitle"), {
            variant: "title",
            role: "heading",
          })}
          {H.muted(t("proxyPaymentsEarnBody"))}
          {LCon.PROFILE_STATUS_CURRENCIES.map((c) => {
            const label = t(CC_LABELS[c]);
            return H.lr(label, {
              key: c,
              leading: pillBox(c, undefined, "$control"),
              trailing: (
                <UI.Switch
                  accessibilityLabel={label}
                  value={sel.includes(c)}
                  disabled={!nsec || saving || notif?.isBusy === true}
                  onValueChange={() => onToggle(c)}
                />
              ),
            });
          })}
          {sel.length > 0 &&
            H.txt(t("proxyPaymentsEarnActive"), {
              variant: "label",
              color: "$accentText",
            })}
        </UI.Stack>,
      )}
      {confirmDlg(
        pending !== null,
        () => setPending(null),
        t("notifications"),
        t("proxyPaymentsNotificationsHint"),
        t("enable"),
        t("payCancel"),
        () => void confirmNotif(),
      )}
    </AppScreen>
  );
}
const BANK_PAYMENT = { kind: "bankPayment" } as const;
const toUp = H.redirectUp(BANK_PAYMENT, BANK_PAYMENT);
const useScanned = () => {
  const payload = useV(SW.bankPaymentPayloadAtom);
  return React.useMemo(
    () => (payload === null ? null : PP.tryParseBankPayment(payload)),
    [payload],
  );
};
const useConfirmed = (p: PP.BankPayment | null) => {
  const edits = useV(SW.bankPaymentEditsAtom);
  return p && edits?.payload === p.payload ? edits.confirmed : null;
};
const useSummary = (p: PP.BankPayment | null, ccOverride?: string) => {
  const { lang } = RM.useTranslation();
  const display = RM.useDisplayAmounts();
  if (!p) return { amount: null, amountSat: null, amountText: "", cc: "" };
  const amount = LW.parseSpdAmount(LW.getSpdField(p, "AM"));
  const cc = (ccOverride ?? LW.getSpdField(p, "CC")).toUpperCase();
  const amountSat = LW.getSpdAmountSat(p, display.fiatRates);
  return {
    amount,
    amountSat,
    amountText: LW.bankPaymentAmountText({
      ...display,
      amount,
      amountSat,
      currency: cc.toLowerCase(),
      lang,
    }),
    cc,
  };
};
export function BankPaymentScreen() {
  const { t } = RM.useTranslation();
  const { push } = Nav.useNavigate();
  const payload = useV(SW.bankPaymentPayloadAtom);
  const payment = useScanned();
  if (payload === null) return toUp;
  return (
    <AppScreen
      route={BANK_PAYMENT}
      trailing={
        payment &&
        H.ibtn(
          "Pencil",
          t("spdPaymentEditFields"),
          () => push({ kind: "bankPaymentEdit" }),
          { size: "sm", testID: "bank-payment-edit" },
        )
      }
    >
      {payment ? (
        <BankPaymentReview key={payment.payload} payment={payment} />
      ) : (
        H.empty(t("spdPaymentInvalid"))
      )}
    </AppScreen>
  );
}
const BADGE_P = {
  position: "absolute",
  right: "$none",
  bottom: "$none",
  minWidth: "$iconSm",
  paddingHorizontal: "$xxs",
  borderRadius: "$pill",
  overflow: "hidden",
  backgroundColor: "$accent",
  color: "$onAccent",
  variant: "caption",
  bold: true,
  textAlign: "center",
} as const;
function BankPaymentReview({ payment }: { payment: PP.BankPayment }) {
  const { t } = RM.useTranslation();
  const { push } = Nav.useNavigate();
  const routeKind = Nav.useCurrentRoute()?.kind;
  const bal = H.useLoadedBalance();
  const defaults = useV(Msg.bankOfferDefaultsAtom);
  const contacts = RC.useBankPaymentOfferContacts(
    payment.payload,
    RC.useContactsListView(false).visibleContacts,
  );
  const { requestBankPaymentOffer } = RMsg.useBankOfferCommands();
  const edited =
    LW.applyBankPaymentEdits(payment, useConfirmed(payment)).payment ?? payment;
  const [status, setStatus] = React.useState<string | null>(null);
  const [tabOk, setTabOk] = React.useState(false);
  const [delaySec, setDelaySec] = React.useState(() =>
    LW.clampOfferDelaySec(defaults.staggerDelaySec),
  );
  const [editedKeys, setEditedKeys] = React.useState<string[] | null>(null);
  const keys =
    editedKeys ??
    LW.getInitialOfferContactKeys(contacts, defaults.recipientCount);
  const selected = keys
    .map((k) => contacts.find((c) => LW.getOfferContactKey(c) === k))
    .filter((c) => c !== undefined);
  const { amount, amountSat, amountText, cc } = useSummary(edited);
  const enough =
    bal !== null &&
    amountSat !== null &&
    amountSat <= bal.cashuBalanceAfterMelt;
  const needTab = !tabOk && !store.canLockAcrossTabs();
  const canReq =
    bal !== null && selected.length > 0 && amountText !== "" && enough;
  const opened = React.useRef(false);
  React.useEffect(() => {
    if (routeKind === "bankPayment") opened.current = false;
  }, [routeKind]);
  const req = H.useSingleFlight(async () => {
    if (!canReq || needTab || opened.current) return;
    setStatus(null);
    const offer = await requestBankPaymentOffer({
      amountSat,
      amountText,
      contacts: selected,
      currency: cc,
      singleTabRiskAccepted: tabOk,
      spdPayload: edited.payload,
      staggerDelaySec: delaySec,
    });
    if (!offer) return setStatus(t("spdPaymentOfferFailed"));
    opened.current = true;
    push({
      kind: "bankPaymentOffer",
      id: offer.chatId,
      offerId: offer.offerId,
    });
  });
  const cta = !enough
    ? t("payInsufficient")
    : !selected.length
      ? t("spdPaymentNoOfferContact")
      : selected.length === 1
        ? t("spdPaymentRequestReimbursementCountOne")
        : H.sub(
            t("spdPaymentRequestReimbursementCountOther"),
            String(selected.length),
          );
  const alert = (tk: I18nKey, lk: I18nKey, onPress: () => void, dk?: I18nKey) =>
    H.notice(t(tk), "accent", {
      icon: "CircleAlert",
      description: dk && t(dk),
      action: { label: t(lk), onPress },
    });
  if (!bal) return H.loading(t("loading"));
  return sheet(
    <DisplayAmount
      amount={amountText || t("spdPaymentAmountUnknown")}
      cycles={amountText !== ""}
      testID="bank-payment-amount"
    />,
    spdRows(LW.buildSpdRows(edited, t), t),
    amount === null
      ? alert("spdPaymentMissingAmountTitle", "spdPaymentFillAmount", () =>
          push({ kind: "bankPaymentEdit" }),
        )
      : needTab
        ? alert(
            "spdPaymentSingleTabWarningTitle",
            "spdPaymentSingleTabContinue",
            () => setTabOk(true),
            "spdPaymentSingleTabWarningBody",
          )
        : H.btn(cta, req.run, {
            testID: "bank-payment-request",
            disabled: !canReq || req.busy,
            loading: req.busy,
            tooltip: !enough ? t("payInsufficient") : undefined,
          }),
    H.rowC(
      "$sm",
      H.txt(t("bankPaymentOfferStaggerDelay"), { variant: "caption", flex: 1 }),
      <UI.Stepper
        accessibilityLabel={t("bankPaymentOfferStaggerDelay")}
        decreaseLabel={t("bankPaymentOfferStaggerDelayDecrease")}
        increaseLabel={t("bankPaymentOfferStaggerDelayIncrease")}
        max={PP.BANK_PAYMENT_OFFER_MAX_STAGGER_DELAY_SEC}
        min={PP.BANK_PAYMENT_OFFER_MIN_STAGGER_DELAY_SEC}
        onValueChange={(v) => setDelaySec(LW.clampOfferDelaySec(v))}
        step={PP.BANK_PAYMENT_OFFER_STAGGER_DELAY_STEP_SEC}
        value={delaySec}
        valueText={`${delaySec} s`}
      />,
    ),
    contacts.length > 0 &&
      H.row(
        { gap: "$xs", flexWrap: "wrap", alignItems: "stretch" },
        ...contacts.map((c) => {
          const k = LW.getOfferContactKey(c);
          const i = keys.indexOf(k);
          const name = (c.name ?? "").trim();
          const outs = c.recentBankPaymentOfferOutcomes ?? [];
          return (
            <UI.OptionTile
              key={k}
              testID="bank-payment-offer-contact"
              aria-label={name || (c.npub ?? "").trim() || t("contact")}
              label={name || t("contact")}
              selected={i !== -1}
              flex={1}
              minWidth="$hero"
              onPress={() =>
                setEditedKeys(
                  keys.includes(k) ? keys.filter((x) => x !== k) : [...keys, k],
                )
              }
              leading={H.col(
                {
                  position: "relative",
                  paddingHorizontal: "$sm",
                  paddingBottom: "$xs",
                },
                <UI.Avatar
                  name={name}
                  size="sm"
                  uri={(c.pictureUrl ?? "").trim() || undefined}
                />,
                i !== -1 &&
                  H.txt(i + 1, {
                    testID: "bank-payment-offer-contact-order",
                    ...BADGE_P,
                  }),
              )}
            >
              {outs.length > 0 &&
                H.row(
                  {
                    testID: "bank-payment-offer-contact-outcomes",
                    gap: "$xs",
                    justifyContent: "center",
                  },
                  ...outs.map((o, idx) => (
                    <UI.StatusDot
                      key={idx}
                      tone={LW.OUTCOME_DOTS[o].tone}
                      accessibilityLabel={t(LW.OUTCOME_DOTS[o].label)}
                    />
                  )),
                )}
            </UI.OptionTile>
          );
        }),
      ),
    errEl(status),
  );
}
export function BankPaymentEditScreen() {
  const route = { kind: "bankPaymentEdit" } as const;
  const setEdits = LR.useAtomSet(SW.bankPaymentEditsAtom);
  const payment = useScanned();
  const confirmed = useConfirmed(payment);
  if (!payment) return toUp;
  return (
    <AppScreen route={route}>
      <BankPaymentFieldsForm
        payment={payment}
        initial={confirmed ?? LW.createDraftFields(payment)}
        onConfirm={(f) => (
          setEdits({ confirmed: f, draft: null, payload: payment.payload }),
          Nav.goBack(route)
        )}
      />
    </AppScreen>
  );
}
export function BankPaymentNewScreen() {
  const { replace } = Nav.useNavigate();
  const setPayload = LR.useAtomSet(SW.bankPaymentPayloadAtom);
  const setEdits = LR.useAtomSet(SW.bankPaymentEditsAtom);
  const [cc, setCc] = React.useState<PP.BankPaymentOfferCurrency>("CZK");
  const [typed, setTyped] = React.useState<LW.BankPaymentFields | null>(null);
  const payment = React.useMemo(() => PP.createBlankBankPayment(cc), [cc]);
  const onCurrency = (code: string, fields: LW.BankPaymentFields) => {
    if (!PP.isBankPaymentOfferCurrency(code) || code === cc) return;
    const next = LW.createDraftFields(PP.createBlankBankPayment(code));
    const carried = Object.entries(fields).filter(
      ([k, v]) => k !== "CC" && k in next && v,
    );
    setTyped(
      carried.length ? { ...next, ...Object.fromEntries(carried) } : null,
    );
    setCc(code);
  };
  return (
    <AppScreen route={{ kind: "bankPaymentNew" }}>
      <BankPaymentFieldsForm
        key={cc}
        payment={payment}
        initial={typed ?? LW.createDraftFields(payment)}
        touched={typed !== null}
        currency={{ value: cc, onChange: onCurrency }}
        onConfirm={(_f, built) => (
          setEdits(null),
          setPayload(built.payload),
          replace(BANK_PAYMENT)
        )}
      />
    </AppScreen>
  );
}
function BankPaymentFieldsForm(p: {
  payment: PP.BankPayment;
  initial: LW.BankPaymentFields;
  touched?: boolean;
  currency?: {
    value: PP.BankPaymentOfferCurrency;
    onChange: (c: string, f: LW.BankPaymentFields) => void;
  };
  onConfirm: (f: LW.BankPaymentFields, built: PP.BankPayment) => void;
}) {
  const { t } = RM.useTranslation();
  const [fields, setFields] = React.useState(p.initial);
  const [touched, setTouched] = React.useState(p.touched ?? false);
  const { error, payment: built } = LW.applyBankPaymentEdits(p.payment, fields);
  const shown = touched ? error : null;
  const { amountText } = useSummary(built, fields["CC"] ?? "");
  const update = (k: string, v: string) => (
    setTouched(true),
    setFields((cur) => ({ ...cur, [k]: v }))
  );
  const keys = [
    "AM" as const,
    ...PP.getBankPaymentEditableFieldKeys(p.payment.format),
  ];
  return sheet(
    amountText && (
      <DisplayAmount amount={amountText} testID="bank-payment-amount" />
    ),
    H.col(
      "$md",
      p.currency && (
        <UI.SelectField
          label={t("spdPaymentCurrency")}
          value={p.currency.value}
          options={PP.BANK_PAYMENT_OFFER_CURRENCIES.map((c) => ({
            label: c,
            value: c,
          }))}
          onValueChange={(c) => p.currency?.onChange(c, fields)}
        />
      ),
      ...keys.map((k) => {
        const label = t(LW.getFieldLabelKey(p.payment.format, k));
        const err = shown?.field === k ? t(shown.key) : undefined;
        const testID = `bank-payment-field-${k}`;
        return k === "DT" ? (
          <UI.DateTimeField
            key={k}
            label={label}
            testID={testID}
            error={err}
            mode="date"
            placeholder={t("spdPaymentDueDateNone")}
            clearLabel={t("spdPaymentDueDateClear")}
            confirmLabel={t("done")}
            value={LW.toDateInputValue(fields[k] ?? "")}
            onChangeText={(v) => update(k, LW.fromDateInputValue(v))}
          />
        ) : (
          H.field(label, fields[k] ?? "", (v) => update(k, v), {
            key: k,
            id: testID,
            testID,
            error: err,
            inputMode: k === "AM" ? "decimal" : undefined,
            trailing: k === "AM" ? (fields["CC"] ?? "") : undefined,
            autoFocus: k === "AM" && !fields[k],
          })
        );
      }),
      shown?.field === null && errEl(t(shown.key)),
    ),
    H.btn(
      t("spdPaymentEditConfirm"),
      () => built && p.onConfirm(fields, built),
      {
        testID: "bank-payment-edit-confirm",
        disabled: !built,
      },
    ),
  );
}
const TONES: Record<OfferStatus, UI.Tone> = {
  ...LW.bankPaymentOfferStatusTones,
  queued: "neutral",
};
const RANK: Partial<Record<PP.BankOfferStatus, number>> = {
  accepted: 2,
  bank_details_sent: 2,
  bank_paid: 3,
  settled: 4,
};
const STEPS: readonly I18nKey[] = [
  "bankPaymentOfferProgressOffered",
  "bankPaymentOfferProgressAccept",
  "bankPaymentOfferProgressBankPayment",
  "bankPaymentOfferProgressSats",
];
const OPEN_ERR: Record<string, I18nKey> = {
  "spd-share-unavailable": "spdPaymentShareUnavailable",
  "spd-service-worker-unavailable": "spdPaymentServiceWorkerUnavailable",
};
const tid = (s: string) => `bank-payment-offer-${s}`;
const cidOf = (m: U.LocalNostrMessage) => m.contactId;
const oidOf = (m: U.LocalNostrMessage) =>
  PP.decodeBankPaymentOffer(m.content)?.offerId ?? "";
const openErr = (e: unknown, t: Translate) =>
  e instanceof Error && e.name === "AbortError"
    ? null
    : t((e instanceof Error && OPEN_ERR[e.message]) || "spdPaymentOpenFailed");
const noop = () => {};
const confirmingAtom = LR.Atom.keepAlive(
  LR.Atom.make<ReadonlySet<string>>(new Set<string>()),
);
const useFlight = () => {
  const ref = React.useRef(new Set<string>());
  const [busy, set] = React.useState<ReadonlySet<string>>(() => new Set());
  const run = async (k: string, fn: () => Promise<void>, lock = k) => {
    if (ref.current.has(lock)) return;
    const tog = (add: boolean) => {
      [lock, k].forEach((x) =>
        add ? ref.current.add(x) : ref.current.delete(x),
      );
      set(new Set(ref.current));
    };
    tog(true);
    try {
      await fn();
    } finally {
      tog(false);
    }
  };
  return { isBusy: (k: string) => busy.has(k), run };
};
const getClosed = (
  e: LW.BankPaymentOfferEntry | null,
  isMine: boolean,
  nowSec: number,
): readonly [I18nKey, I18nKey, I18nKey, boolean?] | null => {
  if (
    !e ||
    PP.isBankPaymentOfferExpired(e.info, e.message.createdAtSec, nowSec)
  )
    return [
      "bankPaymentOfferExpiredTitle",
      "bankPaymentOfferExpiredDescription",
      "close",
    ];
  if (isMine) return null;
  const st = e.info.status;
  if (st === "canceled" && (e.info.bankPaidAtSec ?? 0) > 0)
    return [
      "bankPaymentOfferRejectedTitle",
      "bankPaymentOfferRejectedDescription",
      "chatImageBackToChat",
      true,
    ];
  if (st === "accepted_by_other")
    return [
      "bankPaymentOfferStatusAcceptedByOther",
      "bankPaymentOfferAcceptedByOther",
      "close",
    ];
  if (st === "canceled")
    return [
      "bankPaymentOfferCanceledTitle",
      "bankPaymentOfferCanceledDescription",
      "close",
    ];
  return null;
};
const offerAmt = (info: PP.BankPaymentOfferInfo, fallback: string) =>
  H.ctr(
    "$xs",
    <DisplayAmount
      amount={info.amountSat ?? fallback}
      testID="bank-payment-amount"
    />,
    info.currency !== null &&
      H.pill(info.currency, undefined, { testID: "bank-payment-currency" }),
  );
const progressBar = (status: PP.BankOfferStatus, t: Translate) => {
  const done = RANK[status] ?? 1;
  return H.col(
    { gap: "$xs", width: "100%" },
    <UI.Progress
      accessibilityLabel={t("bankPaymentOfferProgressTitle")}
      segments={STEPS.length}
      value={done}
      max={STEPS.length}
    />,
    H.row(
      { gap: "$xs", alignItems: "flex-start" },
      ...STEPS.map((k, i) =>
        H.txt(t(k), {
          key: k,
          flex: 1,
          variant: "caption",
          bold: true,
          textAlign: "center",
          color: i < done ? "$colorSubtle" : "$colorMuted",
        }),
      ),
    ),
  );
};
export function BankPaymentOfferScreen() {
  const route = Nav.useRoute("bankPaymentOffer");
  const offers = useV(Msg.bankPaymentOfferMessagesAtom);
  const chat = Nav.useRouteItem("bankPaymentOffer", "id", offers, cidOf);
  const offer = Nav.useRouteItem("bankPaymentOffer", "offerId", offers, oidOf);
  if (!route || chat._tag === "NotFound" || offer._tag === "NotFound")
    return H.redirectUp(route, { kind: "contacts" });
  if (chat._tag === "Loading" || offer._tag === "Loading") return null;
  return (
    <OfferDetail
      route={route}
      chatId={chat.value.contactId}
      offerId={oidOf(offer.value)}
    />
  );
}
function OfferDetail({
  route,
  chatId,
  offerId,
}: {
  route: Nav.RouteOf<"bankPaymentOffer">;
  chatId: string;
  offerId: string;
}) {
  const { t } = RM.useTranslation();
  const fmt = RM.useDisplayAmounts().formatDisplayedAmountText;
  const { respondToBankPaymentOffer } = RMsg.useBankOfferCommands();
  const contacts = useV(contactsAtom);
  const ownPubkey = useV(Sess.currentPubkeyAtom);
  const offerMsgs = useV(Msg.bankPaymentOfferMessagesAtom);
  const wallet = H.useWalletCommands();
  const pics = RC.useNostrPictureByNpub();
  const copyText = useCopyText();
  const flight = useFlight();
  const [err, setErr] = React.useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = React.useState(false);
  const [showRows, setShowRows] = React.useState(false);
  H.useObserveAtom(openOfferIdAtom, offerId);
  const entries = React.useMemo(
    () => LW.findOfferEntries(offerMsgs, offerId),
    [offerMsgs, offerId],
  );
  const entry =
    entries.find((e) => e.message.contactId.trim() === chatId) ?? null;
  const nowSec = useNowSec(
    entry !== null && !["settled", "canceled"].includes(entry.info.status),
  );
  const isMine =
    entry !== null &&
    ((entry.info.offererPublicKey ?? "").trim() === (ownPubkey ?? "").trim() ||
      entry.message.direction === "out");
  const active =
    entries
      .filter(({ info }) => !PP.isTerminalBankPaymentOfferStatus(info.status))
      .sort(LW.compareEntries)
      .at(-1) ??
    [...entries].sort(LW.compareEntries).at(-1) ??
    entry;
  const timerEntry = isMine ? active : entry;
  const close = () => (
    store.setBankPaymentOfferMinimized(chatId, offerId, true),
    Nav.goBack(route)
  );
  const settledForPayer = entry?.info.status === "settled" && !isMine;
  React.useEffect(() => {
    if (settledForPayer) {
      store.setBankPaymentOfferMinimized(chatId, offerId, true);
      Nav.goBack(route);
    }
  }, [chatId, offerId, route, settledForPayer]);
  const respond = async (
    m: U.LocalNostrMessage,
    s: PP.BankOfferStatus,
    o?: Parameters<typeof respondToBankPaymentOffer>[2],
  ) => {
    setErr(null);
    const ok = await respondToBankPaymentOffer(m, s, o);
    if (!ok) setErr(t("spdPaymentOfferFailed"));
    return ok;
  };
  const onExtend = async () => {
    if (
      !timerEntry ||
      !PP.hasBankPaymentOfferTimedPhase(timerEntry.info.status)
    )
      return;
    const exp = PP.bankPaymentOfferExpiresAtSec(
      timerEntry.info,
      timerEntry.message.createdAtSec,
    );
    if (exp !== null)
      await respond(timerEntry.message, timerEntry.info.status, {
        expiresAtSec:
          Math.max(exp, U.nowSeconds()) + PP.BANK_PAYMENT_OFFER_EXTENSION_SEC,
        extensionSec: PP.BANK_PAYMENT_OFFER_EXTENSION_SEC,
        withPush: true,
      });
  };
  const act = (
    id: string,
    key: I18nKey,
    fn: () => Promise<void>,
    o?: H.BtnP & { lock?: string },
  ) => {
    const { lock, ...rest } = o ?? {};
    const busy = flight.isBusy(id);
    return H.btn(t(key), () => flight.run(id, fn, lock), {
      key: id,
      testID: tid(id),
      loading: busy,
      disabled: lock ? flight.isBusy(lock) : busy,
      ...rest,
    });
  };
  const timer = (rem: number) =>
    H.row(
      { gap: "$xs", justifyContent: "center", alignItems: "center" },
      H.txt(LW.formatRemainingTime(rem, t), {
        bold: true,
        color: "$colorSubtle",
      }),
      act("extend", "bankPaymentOfferExtendOneMinute", onExtend, {
        size: "sm",
        variant: "secondary",
        disabled: rem <= 0 || flight.isBusy("extend"),
        "aria-label": t("bankPaymentOfferNeedMoreTime"),
      }),
    );
  const contactOf = (id: string) =>
    contacts.find((c) => (c.id ?? "").trim() === id.trim());
  const amountText = entry?.info.amountSat
    ? fmt(entry.info.amountSat)
    : (entry?.info.amountText ?? "");
  const requester =
    (entry && (contactOf(entry.message.contactId)?.name ?? "").trim()) ||
    t("unknownContactTitle");
  const remOf = (e: LW.BankPaymentOfferEntry) => {
    const exp = PP.bankPaymentOfferExpiresAtSec(e.info, e.message.createdAtSec);
    return exp === null ? null : exp - nowSec;
  };
  const closed = getClosed(entry, isMine, nowSec);
  const renderOfferer = (cur: LW.BankPaymentOfferEntry) => {
    const rem = remOf(cur);
    const canSettle = cur.info.status === "bank_paid";
    const canCancel = !["settled", "canceled"].includes(cur.info.status);
    const acc = entries.find(({ info }) =>
      ["accepted", "bank_details_sent", "bank_paid"].includes(info.status),
    );
    const accName = acc
      ? (contactOf(acc.message.contactId)?.name ?? "").trim()
      : "";
    const owner = parsePubkey(ownPubkey ?? "");
    const rec = owner
      ? store
          .readBankPaymentOfferStaggerRecords(owner)
          .find((x) => x.offerId === offerId)
      : undefined;
    const queued = rec
      ? LW.queuedBankPaymentOfferRecipients(rec, contacts, entries)
      : [];
    const [cTitle, cBody, cBtn]: readonly [I18nKey, I18nKey, I18nKey] =
      canSettle
        ? [
            "bankPaymentOfferNotPaidConfirmTitle",
            "bankPaymentOfferNotPaidConfirmBody",
            "bankPaymentOfferNotPaid",
          ]
        : [
            "bankPaymentOfferCancelConfirmTitle",
            "bankPaymentOfferCancelConfirmBody",
            "bankPaymentOfferCancel",
          ];
    const row = (
      key: string,
      ct: U.ContactRowLike | null | undefined,
      st: OfferStatus,
      label: string,
    ) => {
      const name = (ct?.name ?? "").trim() || t("unknownContactTitle");
      return H.lr(name, {
        key,
        testID: tid(`recipient-${st}`),
        leading: (
          <UI.Avatar
            name={name}
            uri={
              LCon.contactPictureUrl(
                U.normalizeNpubIdentifier(ct?.npub ?? ""),
                pics,
              ) ?? undefined
            }
          />
        ),
        trailing: pillBox(label, TONES[st]),
      });
    };
    return (
      <>
        {H.ctr(
          "$sm",
          offerAmt(cur.info, amountText),
          progressBar(cur.info.status, t),
          rem !== null && timer(rem),
          acc &&
            mc(
              accName
                ? H.sub(t("bankPaymentOfferProgressAcceptedByName"), accName)
                : t("bankPaymentOfferProgressAcceptedInfo"),
            ),
        )}
        {H.col(
          "$xs",
          ...entries.map((e) =>
            row(
              e.message.contactId,
              contactOf(e.message.contactId),
              e.info.status,
              LW.getBankPaymentOfferStatusLabel(e.info.status, false, t),
            ),
          ),
          ...queued.map(({ contact, peer }) =>
            row(peer, contact, "queued", t("bankPaymentOfferStatusQueued")),
          ),
        )}
        <PaymentConfirmation chatId={chatId} offerId={offerId} />
        {canSettle &&
          act(
            "settle",
            "bankPaymentOfferSettle",
            async () =>
              void (await wallet?.().settleBankPaymentOffer(cur.message)),
            { icon: "Check" },
          )}
        {canCancel &&
          H.sbtn(t(cBtn), () => setConfirmCancel(true), {
            icon: "X",
            disabled: flight.isBusy("cancel"),
            testID: tid("cancel"),
          })}
        {errEl(err)}
        {confirmDlg(
          confirmCancel,
          () => setConfirmCancel(false),
          t(cTitle),
          t(cBody),
          t(cBtn),
          t("back"),
          () => (
            setConfirmCancel(false),
            void flight.run(
              "cancel",
              async () => void (await respond(cur.message, "canceled")),
            )
          ),
          true,
          tid("cancel-confirm"),
        )}
      </>
    );
  };
  const renderPayer = (e: LW.BankPaymentOfferEntry) => {
    const { status } = e.info;
    const rem = remOf(e);
    const intro = H.col(
      { alignItems: "center", gap: "$sm", width: "100%" },
      H.txt(H.sub(t("bankPaymentOfferRequestedBy"), requester), {
        variant: "title",
        textAlign: "center",
      }),
      offerAmt(e.info, amountText),
      progressBar(status, t),
    );
    if (status === "offered" && e.message.direction === "in") {
      const ans = (s: "accepted" | "declined") => async () => {
        if ((await respond(e.message, s)) && s === "declined")
          Nav.goBack(route);
      };
      return (
        <>
          {H.ctr("$md", intro, timer(rem ?? 0))}
          {errEl(err)}
          {H.col(
            "$sm",
            act("accept", "bankPaymentOfferAccept", ans("accepted"), {
              lock: "a",
            }),
            act("decline", "decline", ans("declined"), {
              lock: "a",
              variant: "secondary",
            }),
          )}
        </>
      );
    }
    const pay = e.info.spdPayload
      ? PP.tryParseBankPayment(e.info.spdPayload)
      : null;
    if (!pay && status !== "accepted" && status !== "bank_paid")
      return H.empty(t("spdPaymentInvalid"));
    if (status === "bank_paid")
      return (
        <>
          {H.ctr(
            "$md",
            hd(t("bankPaymentOfferWaitingForSatsTitle")),
            offerAmt(e.info, amountText),
            progressBar(status, t),
          )}
          <PaymentConfirmation
            chatId={chatId}
            offerId={offerId}
            entry={e}
            onError={setErr}
          />
          {H.ctr(
            "$md",
            mc(
              H.sub(t("bankPaymentOfferWaitingForSatsDescription"), requester),
            ),
            rem !== null && timer(rem),
          )}
          {errEl(err)}
        </>
      );
    if (!pay)
      return H.ctr(
        "$md",
        intro,
        mc(H.sub(t("bankPaymentOfferDescriptionAcceptedIncoming"), amountText)),
        rem !== null && timer(rem),
      );
    const canPay =
      status === "bank_details_sent" && e.message.direction === "in";
    const openBank = async (fn: (spd: string) => Promise<void>) => {
      const spd = (e.info.spdPayload ?? "").trim();
      if (!spd) return;
      setErr(null);
      await fn(spd).catch((x: unknown) => setErr(openErr(x, t)));
    };
    return (
      <>
        {H.ctr("$xs", intro, rem !== null && timer(rem))}
        {H.ctr(
          "$none",
          <UI.QRCode
            value={(e.info.spdPayload ?? "").trim()}
            accessibilityLabel={t("bankPaymentOfferQr")}
          />,
        )}
        {act(
          "paid",
          "bankPaymentOfferMarkPaid",
          async () =>
            void (
              status === "bank_details_sent" &&
              (await respond(e.message, "bank_paid"))
            ),
          { icon: "Check", disabled: !canPay || flight.isBusy("paid") },
        )}
        {H.sbtn(t("bankPaymentOfferDetails"), () => setShowRows((v) => !v), {
          icon: showRows ? "ChevronUp" : "ChevronDown",
          "aria-expanded": showRows,
        })}
        {showRows &&
          spdRows(
            LW.buildPaymentRows(pay, t),
            t,
            "bank-payment-fields",
            (v) => void copyText(v),
          )}
        {H.row(
          "$sm",
          act(
            "open-in-bank",
            "spdPaymentOpenInBank",
            () => openBank(Spd.openSpdPaymentInBank),
            { flex: 1, variant: "secondary", icon: "Landmark" },
          ),
          act(
            "share-jpg",
            "spdPaymentOpenWithJpg",
            () => openBank(Spd.shareSpdPaymentQrJpeg),
            { flex: 1, variant: "secondary", icon: "Share2" },
          ),
        )}
        {errEl(err)}
      </>
    );
  };
  const body = closed ? (
    <>
      {H.col(
        { alignItems: "center", gap: "$md", paddingVertical: "$xl" },
        hd(t(closed[0])),
        closed[3] && entry && offerAmt(entry.info, amountText),
        mc(H.sub(t(closed[1]), requester)),
      )}
      {H.btn(t(closed[2]), close, tid("close"))}
    </>
  ) : !entry ? null : isMine && active ? (
    renderOfferer(active)
  ) : (
    renderPayer(entry)
  );
  return (
    <AppScreen route={route} onBack={close}>
      {sheet(body)}
    </AppScreen>
  );
}
const confBox = (t: Translate, body: React.ReactNode) =>
  H.col(
    { alignItems: "center", gap: "$sm", width: "100%" },
    H.txt(t("bankPaymentOfferConfirmation"), { bold: true }),
    body,
  );
function PaymentConfirmation(p: {
  chatId: string;
  offerId: string;
  entry?: LW.BankPaymentOfferEntry;
  onError?: (msg: string | null) => void;
}) {
  const { t } = RM.useTranslation();
  const offers = useV(Msg.bankPaymentOfferMessagesAtom);
  const chat = useV(Msg.chatMessagesAtom(p.chatId));
  const c = React.useMemo(
    () => LW.findPaymentConfirmation(offers, chat, p.chatId, p.offerId),
    [chat, offers, p.chatId, p.offerId],
  );
  const reg = React.useContext(LR.RegistryContext);
  const key = `${useV(Sess.currentPubkeyAtom)}\n${p.offerId}`;
  const setGuard = React.useCallback(
    (add: boolean) => {
      const next = new Set(reg.get(confirmingAtom));
      if (add ? (next.add(key), true) : next.delete(key))
        reg.set(confirmingAtom, next);
    },
    [key, reg],
  );
  React.useEffect(() => {
    if (c) setGuard(false);
  }, [c, setGuard]);
  if (c) {
    const Bubble = LC.isPrivatePdfPayload(c.payload)
      ? PrivateFileBubble
      : PrivateImageBubble;
    return confBox(
      t,
      <Bubble
        payload={c.payload}
        rumorId={(c.message.rumorId ?? "").trim() || null}
        shown
      />,
    );
  }
  return p.entry && p.onError ? (
    <ConfirmationAttach
      chatId={p.chatId}
      offerId={p.offerId}
      entry={p.entry}
      onError={p.onError}
      guardKey={key}
      setGuard={setGuard}
    />
  ) : null;
}
function ConfirmationAttach(p: {
  chatId: string;
  offerId: string;
  entry: LW.BankPaymentOfferEntry;
  onError: (msg: string | null) => void;
  guardKey: string;
  setGuard: (add: boolean) => void;
}) {
  const { t } = RM.useTranslation();
  const actions = useChatActions(
    p.chatId,
    RC.useChatContactById(p.chatId),
    useV(Msg.chatMessagesAtom(p.chatId)),
    noop,
  );
  const [pending, setPending] = React.useState<{
    name: string;
    uri: string | null;
  } | null>(null);
  const reg = React.useContext(LR.RegistryContext);
  const attaching = useV(confirmingAtom).has(p.guardKey);
  const attach = async (file: StagedFile) => {
    const already = LW.findPaymentConfirmation(
      reg.get(Msg.bankPaymentOfferMessagesAtom),
      reg.get(Msg.chatMessagesAtom(p.chatId)),
      p.chatId,
      p.offerId,
    );
    if (reg.get(confirmingAtom).has(p.guardKey) || already)
      return Spd.releaseStagedFile(file);
    const rej = LC.getChatAttachmentRejection(file);
    if (rej) return (Spd.releaseStagedFile(file), p.onError(t(rej)));
    p.onError(null);
    p.setGuard(true);
    setPending({ name: file.name, uri: file.previewUri });
    let sent = false;
    try {
      sent = await actions.sendFileReply(file, p.entry.message);
    } finally {
      Spd.releaseStagedFile(file);
      if (!sent) {
        setPending(null);
        p.setGuard(false);
      }
    }
  };
  const picker = usePickFiles(
    {
      title: t("bankPaymentOfferAttachConfirmation"),
      multiple: false,
      accept: "imagesAndPdf",
    },
    (f) => f[0] && void attach(f[0]),
  );
  if (pending)
    return confBox(
      t,
      pending.uri ? (
        <UI.ImageAttachment
          uri={pending.uri}
          accessibilityLabel={t("bankPaymentOfferConfirmation")}
          errorLabel={t("chatImageLoadFailed")}
        />
      ) : (
        <UI.FileAttachment name={pending.name} />
      ),
    );
  return (
    <>
      {picker.sheet}
      {H.btn(t("bankPaymentOfferAttachConfirmation"), picker.pick, {
        icon: "ImagePlus",
        loading: attaching,
        testID: tid("attach-confirmation"),
      })}
    </>
  );
}
