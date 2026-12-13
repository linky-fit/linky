import { parsePubkey } from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import type { I18nKey, Translate } from "@linky-fit/linky-core/i18n/index";
import * as BF from "@linky-fit/linky-core/lib/bankPaymentForm";
import * as Entries from "@linky-fit/linky-core/lib/bankPaymentOfferEntries";
import * as Labels from "@linky-fit/linky-core/lib/bankPaymentOfferLabels";
import type { BankPaymentOfferPeerNotice } from "@linky-fit/linky-core/lib/chatMessageViewModels";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import * as Status from "@linky-fit/linky-core/lib/nostrStatus";
import { isPrivatePdfPayload } from "@linky-fit/linky-core/lib/privateImageMessage";
import { getChatAttachmentRejection } from "@linky-fit/linky-core/lib/privateImageUpload";
import { useBankPaymentOfferContacts } from "@linky-fit/linky-core/react/contacts/useBankPaymentOfferContacts";
import { useChatContactById } from "@linky-fit/linky-core/react/contacts/useChatContact";
import { useContactsListView } from "@linky-fit/linky-core/react/contacts/useContactsList";
import { useProxyPaymentPayerContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useBankOfferCommands } from "@linky-fit/linky-core/react/messages/useBankPaymentOffers";
import { useProfileStatusEditor } from "@linky-fit/linky-core/react/profile/useProfileStatusEditor";
import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import * as OfferAtoms from "@linky-fit/linky-core/state/messages/bankOffers";
import { chatMessagesAtom } from "@linky-fit/linky-core/state/messages/readModel";
import * as Session from "@linky-fit/linky-core/state/session/session";
import { scanCommandsAtom } from "@linky-fit/linky-core/state/shell/scan";
import * as BankAtoms from "@linky-fit/linky-core/state/wallet/bankPayment";
import type * as AT from "@linky-fit/linky-core/types/appTypes";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import * as PP from "@linky-fit/proxy-payment";
import * as UI from "@linky-fit/ui";
import { Redirect } from "expo-router";
import * as React from "react";
import { useChatActions } from "../chat/useChatActions";
import { useCopyText } from "../contacts/clipboard";
import { PrivateFileBubble } from "../files/PrivateFileBubble";
import { PrivateImageBubble } from "../files/PrivateImageBubble";
import { usePickFiles } from "../files/usePickFiles";
import { AppScreen } from "../navigation/AppScreen";
import * as Nav from "../navigation/navigate";
import { routePath, upOf, type RouteOf } from "../navigation/routes";
import { bankPaymentOfferStorage as store } from "../platform/bankPaymentOfferStorage";
import { releaseStagedFile } from "../platform/pickedFiles";
import * as Spd from "../platform/spdPayment";
import type { StagedFile } from "../platform/stagedFile";
import { useNotificationsSwitch } from "../push/useNotificationsSwitch";
import { ScanButton } from "../scan/ScanButton";
import { DisplayAmount } from "../wallet/DisplayAmount";
import { useLoadedBalance } from "../wallet/useBalance";
import { useSingleFlight } from "../wallet/useSingleFlight";
import { useWalletCommands } from "../wallet/useWalletCommands";
import { useNowSec, useObserveOpenOffer } from "./openOffer";

const { Button: B, ListRow: LRw, Notice, Pill, Row, Stack, Text: Tx } = UI;
type BtnP = Partial<React.ComponentProps<typeof B>>;
type StackP = React.ComponentProps<typeof Stack>;
type RowItem = {
  readonly key: string;
  readonly label: string;
  readonly value: string;
};
type OfferStatus = PP.BankOfferStatus | "queued";
type OfferContact = AT.ContactRowLike & {
  readonly pictureUrl?: string | null;
  readonly recentBankPaymentOfferOutcomes?: readonly PP.BankPaymentOfferOutcome[];
};
const Sheet = (p: StackP) => (
  <Stack
    gap="$lg"
    width="100%"
    maxWidth="$sheetWidth"
    alignSelf="center"
    {...p}
  />
);
const C = (p: StackP) => <Stack alignItems="center" {...p} />;
const H = ({ s }: { s: string }) => (
  <Tx variant="heading" role="heading" textAlign="center">
    {s}
  </Tx>
);
const M = ({ s, c }: { s: string; c?: boolean }) => (
  <Tx color="$colorMuted" textAlign={c ? "center" : undefined}>
    {s}
  </Tx>
);
const Err = ({ e }: { e: string | null }) =>
  e ? <Notice tone="danger" title={e} /> : null;
const fmt = (t: Translate, k: I18nKey, v: string) =>
  t(k).replace(/\{[^}]+\}/, v);
const PillBox = ({
  w,
  ...p
}: React.ComponentProps<typeof Pill> & { w?: StackP["minWidth"] }) => (
  <Stack minWidth={w}>
    <Pill size="sm" {...p} />
  </Stack>
);
const Confirm = (p: {
  open: boolean;
  off: () => void;
  title: string;
  desc: string;
  ok: string;
  no: string;
  danger?: boolean;
  tid?: string;
  onOk: () => void;
}) => (
  <UI.Dialog
    open={p.open}
    onOpenChange={(o) => !o && p.off()}
    title={p.title}
    description={p.desc}
    actions={
      <>
        <B
          variant={p.danger ? "danger" : "primary"}
          testID={p.tid}
          onPress={p.onOk}
        >
          {p.ok}
        </B>
        <B variant="secondary" onPress={p.off}>
          {p.no}
        </B>
      </>
    }
  />
);
const SpdRows = (p: {
  rows: readonly RowItem[];
  tid?: string;
  t: Translate;
  onCopy?: (v: string) => void;
}) => (
  <Stack gap="$xs" testID={p.tid}>
    {p.rows.map((r) => (
      <LRw
        key={r.key}
        testID="bank-payment-row"
        title={r.label}
        value={p.onCopy ? undefined : r.value}
        trailing={
          p.onCopy && (
            <B
              variant="ghost"
              size="sm"
              icon="Copy"
              tooltip={p.t("copy")}
              onPress={() => p.onCopy?.(r.value)}
            >
              {r.value}
            </B>
          )
        }
      />
    ))}
  </Stack>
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
const NOTICE_KEYS: Record<BankPaymentOfferPeerNotice, I18nKey> = {
  accepted_by_other: "bankPaymentOfferAcceptedByOther",
  backup_recipient: "bankPaymentOfferBackupRecipient",
};

export interface BankOfferCardProps {
  readonly info: PP.BankPaymentOfferInfo;
  readonly isOut: boolean;
  readonly createdAtSec: number;
  readonly peerNotice: BankPaymentOfferPeerNotice | null;
  readonly canOpenDetails: boolean;
  readonly canSettle: boolean;
  readonly settleDisabled: boolean;
  readonly formatDisplayedAmountText: (amountSat: number) => string;
  readonly t: Translate;
  readonly onOpenDetails: () => void;
  readonly onSettle: () => Promise<void>;
}

/** A proxy payment offer in its conversation: amount, status, countdown, and actions. */
export function BankOfferCard(p: BankOfferCardProps) {
  const { info, isOut, t } = p;
  const timed = PP.hasBankPaymentOfferTimedPhase(info.status);
  const nowSec = useNowSec(timed);
  const settle = useSingleFlight(p.onSettle);
  const unmatched = Labels.getUnmatchedBankPaymentOfferStatus(info);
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
    dk && fmt(t, dk, amt),
    p.peerNotice && t(NOTICE_KEYS[p.peerNotice]),
  ].filter(Boolean);
  return (
    <Stack testID={cid("card")} data-status={status} gap="$sm" minWidth="$qr">
      <Row justifyContent="space-between" gap="$sm">
        <Tx eyebrow>{t("bankPaymentOfferTitle")}</Tx>
        <Pill
          size="sm"
          label={Labels.getBankPaymentOfferStatusLabel(status, !isOut, t)}
          tone={Labels.bankPaymentOfferStatusTones[status]}
        />
      </Row>
      {!unmatched && <UI.Amount size="md" value={amt} />}
      {!unmatched && info.currency !== null && (
        <Row>
          <Pill size="sm" label={info.currency} testID={cid("currency")} />
        </Row>
      )}
      {notes.map((line, i) => (
        <Tx key={i} variant="caption" color="$colorMuted">
          {line}
        </Tx>
      ))}
      {rem !== null && (
        <Tx variant="caption" bold color="$colorSubtle">
          {Labels.formatRemainingTime(rem, t)}
        </Tx>
      )}
      {p.canOpenDetails &&
        !PP.isTerminalBankPaymentOfferStatus(info.status) && (
          <Stack gap="$sm">
            <B
              icon="Info"
              variant={p.canSettle ? "secondary" : "primary"}
              testID={cid("details")}
              onPress={p.onOpenDetails}
            >
              {t("details")}
            </B>
            {p.canSettle && (
              <B
                icon="Check"
                loading={settle.busy}
                disabled={p.settleDisabled || settle.busy}
                testID={cid("settle")}
                onPress={() => void settle.run()}
              >
                {t("bankPaymentOfferMarkDone")}
              </B>
            )}
          </Stack>
        )}
    </Stack>
  );
}

const CC_LABELS: Record<Status.ProfileStatusCurrency, I18nKey> = {
  BRL: "proxyPaymentsProvideBrl",
  CZK: "proxyPaymentsProvideCzk",
  EUR: "proxyPaymentsProvideEur",
};
const PROXY_ROUTE = { kind: "proxyPayments" } as const;

/** Paying a bank QR through contacts, who pays in which currency, and the currencies the user pays in. */
export function ProxyPaymentsScreen() {
  const scanRef = UI.useTourTarget("proxy-scan");
  const earnRef = UI.useTourTarget("proxy-earn");
  const { t } = useTranslation();
  const { push } = Nav.useNavigate();
  const scan = LR.useAtomValue(scanCommandsAtom);
  const nsec = LR.useAtomValue(Session.currentNsecAtom);
  const {
    profileStatusIsSaving: saving,
    selectedProfileStatusCurrencies: sel,
    toggleProfileStatusCurrency: tog,
  } = useProfileStatusEditor();
  const payers = useProxyPaymentPayerContacts();
  const toast = usePushToast();
  const notif = useNotificationsSwitch();
  const [pending, setPending] =
    React.useState<Status.ProfileStatusCurrency | null>(null);
  const onToggle = (c: Status.ProfileStatusCurrency) =>
    !sel.includes(c) && notif && !notif.enabled ? setPending(c) : void tog(c);
  const confirmNotif = async () => {
    const c = pending;
    setPending(null);
    if (!c || !notif) return;
    if (!(await notif.setEnabled(true)))
      return toast(t("proxyPaymentsNotificationsRequired"));
    await tog(c);
  };
  const groups = Status.PROFILE_STATUS_CURRENCIES.flatMap((currency) => {
    const people = payers
      .filter(({ currencies }) => currencies.includes(currency))
      .map(({ contact, pictureUrl }) => ({
        name: (contact.name ?? "").trim(),
        uri: pictureUrl ?? undefined,
      }));
    return people.length ? [{ currency, people }] : [];
  });
  return (
    <AppScreen route={PROXY_ROUTE} trailing={<ScanButton entryPoint="send" />}>
      <Sheet gap="$xxxl">
        <Stack gap="$sm">
          <Tx variant="heading" role="heading">
            {t("proxyPaymentsHeroTitle")}
          </Tx>
          <M s={t("proxyPaymentsHeroBody")} />
        </Stack>
        <Row gap="$sm">
          <B
            icon="ScanLine"
            flex={1}
            flexDirection="column"
            paddingVertical="$xl"
            onPress={() => void scan?.read().openWalletScan()}
            ref={scanRef}
          >
            {t("proxyPaymentsScanBankQr")}
          </B>
          <B
            icon="PencilLine"
            variant="secondary"
            flex={1}
            flexDirection="column"
            paddingVertical="$xl"
            testID="proxy-enter-manually"
            onPress={() => push({ kind: "bankPaymentNew" })}
          >
            {t("proxyPaymentsEnterManually")}
          </B>
        </Row>
        <Stack gap="$sm">
          <Tx variant="title" role="heading">
            {t("proxyPaymentsPayersTitle")}
          </Tx>
          {groups.length === 0 ? (
            <M s={t("proxyPaymentsPayersEmpty")} />
          ) : (
            groups.map(({ currency, people }) => (
              <Row
                key={currency}
                alignItems="center"
                gap="$sm"
                testID="proxy-payers-row"
              >
                <PillBox label={currency} />
                <UI.AvatarGroup people={people} />
                <Tx
                  variant="label"
                  color="$colorMuted"
                  numberOfLines={1}
                  flexShrink={1}
                >
                  {people.map(({ name }) => name).join(", ")}
                </Tx>
              </Row>
            ))
          )}
        </Stack>
        <UI.Divider />
        <Stack gap="$sm" ref={earnRef}>
          <Tx variant="title" role="heading">
            {t("proxyPaymentsEarnTitle")}
          </Tx>
          <M s={t("proxyPaymentsEarnBody")} />
          {Status.PROFILE_STATUS_CURRENCIES.map((c) => {
            const label = t(CC_LABELS[c]);
            return (
              <LRw
                key={c}
                leading={<PillBox w="$control" label={c} />}
                title={label}
                trailing={
                  <UI.Switch
                    accessibilityLabel={label}
                    value={sel.includes(c)}
                    disabled={!nsec || saving || notif?.isBusy === true}
                    onValueChange={() => onToggle(c)}
                  />
                }
              />
            );
          })}
          {sel.length > 0 && (
            <Tx variant="label" color="$accentText">
              {t("proxyPaymentsEarnActive")}
            </Tx>
          )}
        </Stack>
      </Sheet>
      <Confirm
        open={pending !== null}
        off={() => setPending(null)}
        title={t("notifications")}
        desc={t("proxyPaymentsNotificationsHint")}
        ok={t("enable")}
        no={t("payCancel")}
        onOk={() => void confirmNotif()}
      />
    </AppScreen>
  );
}

const BANK_PAYMENT = { kind: "bankPayment" } as const;
const toUp = <Redirect href={routePath(upOf(BANK_PAYMENT) ?? BANK_PAYMENT)} />;
const useScanned = () => {
  const payload = LR.useAtomValue(BankAtoms.bankPaymentPayloadAtom);
  return React.useMemo(
    () => (payload === null ? null : PP.tryParseBankPayment(payload)),
    [payload],
  );
};
const useConfirmed = (p: PP.BankPayment | null) => {
  const edits = LR.useAtomValue(BankAtoms.bankPaymentEditsAtom);
  return p && edits?.payload === p.payload ? edits.confirmed : null;
};
const useSummary = (p: PP.BankPayment | null, ccOverride?: string) => {
  const { lang } = useTranslation();
  const display = useDisplayAmounts();
  if (!p) return { amount: null, amountSat: null, amountText: "", cc: "" };
  const amount = BF.parseSpdAmount(BF.getSpdField(p, "AM"));
  const cc = (ccOverride ?? BF.getSpdField(p, "CC")).toUpperCase();
  const amountSat = BF.getSpdAmountSat(p, display.fiatRates);
  const amountText = BF.bankPaymentAmountText({
    ...display,
    amount,
    amountSat,
    currency: cc.toLowerCase(),
    lang,
  });
  return { amount, amountSat, amountText, cc };
};

/** The bank QR to have paid: its fields, contacts to ask, and stagger delay. */
export function BankPaymentScreen() {
  const { t } = useTranslation();
  const { push } = Nav.useNavigate();
  const payload = LR.useAtomValue(BankAtoms.bankPaymentPayloadAtom);
  const payment = useScanned();
  if (payload === null) return toUp;
  return (
    <AppScreen
      route={BANK_PAYMENT}
      trailing={
        payment && (
          <UI.IconButton
            icon="Pencil"
            size="sm"
            accessibilityLabel={t("spdPaymentEditFields")}
            testID="bank-payment-edit"
            onPress={() => push({ kind: "bankPaymentEdit" })}
          />
        )
      }
    >
      {payment ? (
        <BankPaymentReview key={payment.payload} payment={payment} />
      ) : (
        <UI.EmptyState title={t("spdPaymentInvalid")} />
      )}
    </AppScreen>
  );
}

const BADGE_PROPS = {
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

function OfferContactTile({
  c,
  order,
  onToggle,
  t,
}: {
  c: OfferContact;
  order: number | null;
  onToggle: () => void;
  t: Translate;
}) {
  const name = (c.name ?? "").trim();
  const outcomes = c.recentBankPaymentOfferOutcomes ?? [];
  return (
    <UI.OptionTile
      testID="bank-payment-offer-contact"
      aria-label={name || (c.npub ?? "").trim() || t("contact")}
      label={name || t("contact")}
      selected={order !== null}
      flex={1}
      minWidth="$hero"
      onPress={onToggle}
      leading={
        <Stack position="relative" paddingHorizontal="$sm" paddingBottom="$xs">
          <UI.Avatar
            name={name}
            size="sm"
            uri={(c.pictureUrl ?? "").trim() || undefined}
          />
          {order !== null && (
            <Tx testID="bank-payment-offer-contact-order" {...BADGE_PROPS}>
              {order}
            </Tx>
          )}
        </Stack>
      }
    >
      {outcomes.length > 0 && (
        <Row
          testID="bank-payment-offer-contact-outcomes"
          gap="$xs"
          justifyContent="center"
        >
          {outcomes.map((o, i) => (
            <UI.StatusDot
              key={i}
              tone={BF.OUTCOME_DOTS[o].tone}
              accessibilityLabel={t(BF.OUTCOME_DOTS[o].label)}
            />
          ))}
        </Row>
      )}
    </UI.OptionTile>
  );
}

function BankPaymentReview({ payment }: { payment: PP.BankPayment }) {
  const { t } = useTranslation();
  const { push } = Nav.useNavigate();
  const routeKind = Nav.useCurrentRoute()?.kind;
  const balance = useLoadedBalance();
  const defaults = LR.useAtomValue(OfferAtoms.bankOfferDefaultsAtom);
  const contacts = useBankPaymentOfferContacts(
    payment.payload,
    useContactsListView(false).visibleContacts,
  );
  const { requestBankPaymentOffer } = useBankOfferCommands();
  const edited =
    BF.applyBankPaymentEdits(payment, useConfirmed(payment)).payment ?? payment;
  const [status, setStatus] = React.useState<string | null>(null);
  const [tabOk, setTabOk] = React.useState(false);
  const [delaySec, setDelaySec] = React.useState(() =>
    BF.clampOfferDelaySec(defaults.staggerDelaySec),
  );
  const [editedKeys, setEditedKeys] = React.useState<string[] | null>(null);
  const keys =
    editedKeys ??
    BF.getInitialOfferContactKeys(contacts, defaults.recipientCount);
  const selected = keys
    .map((k) => contacts.find((c) => BF.getOfferContactKey(c) === k))
    .filter((c) => c !== undefined);
  const { amount, amountSat, amountText, cc } = useSummary(edited);
  const enough =
    balance !== null &&
    amountSat !== null &&
    amountSat <= balance.cashuBalanceAfterMelt;
  const needTab = !tabOk && !store.canLockAcrossTabs();
  const canReq =
    balance !== null && selected.length > 0 && amountText !== "" && enough;
  const opened = React.useRef(false);
  React.useEffect(() => {
    if (routeKind === "bankPayment") opened.current = false;
  }, [routeKind]);
  const req = useSingleFlight(async () => {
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
    : selected.length === 0
      ? t("spdPaymentNoOfferContact")
      : selected.length === 1
        ? t("spdPaymentRequestReimbursementCountOne")
        : fmt(
            t,
            "spdPaymentRequestReimbursementCountOther",
            String(selected.length),
          );
  const alert = (
    tk: I18nKey,
    lk: I18nKey,
    onPress: () => void,
    dk?: I18nKey,
  ) => (
    <Notice
      tone="accent"
      icon="CircleAlert"
      title={t(tk)}
      description={dk && t(dk)}
      action={{ label: t(lk), onPress }}
    />
  );
  if (balance === null) return <UI.LoadingState label={t("loading")} />;
  return (
    <Sheet>
      <DisplayAmount
        amount={amountText || t("spdPaymentAmountUnknown")}
        cycles={amountText !== ""}
        testID="bank-payment-amount"
      />
      <SpdRows rows={BF.buildSpdRows(edited, t)} t={t} />
      {amount === null ? (
        alert("spdPaymentMissingAmountTitle", "spdPaymentFillAmount", () =>
          push({ kind: "bankPaymentEdit" }),
        )
      ) : needTab ? (
        alert(
          "spdPaymentSingleTabWarningTitle",
          "spdPaymentSingleTabContinue",
          () => setTabOk(true),
          "spdPaymentSingleTabWarningBody",
        )
      ) : (
        <B
          testID="bank-payment-request"
          disabled={!canReq || req.busy}
          loading={req.busy}
          tooltip={!enough ? t("payInsufficient") : undefined}
          onPress={() => void req.run()}
        >
          {cta}
        </B>
      )}
      <Row gap="$sm" alignItems="center">
        <Tx variant="caption" flex={1}>
          {t("bankPaymentOfferStaggerDelay")}
        </Tx>
        <UI.Stepper
          accessibilityLabel={t("bankPaymentOfferStaggerDelay")}
          decreaseLabel={t("bankPaymentOfferStaggerDelayDecrease")}
          increaseLabel={t("bankPaymentOfferStaggerDelayIncrease")}
          max={PP.BANK_PAYMENT_OFFER_MAX_STAGGER_DELAY_SEC}
          min={PP.BANK_PAYMENT_OFFER_MIN_STAGGER_DELAY_SEC}
          onValueChange={(v) => setDelaySec(BF.clampOfferDelaySec(v))}
          step={PP.BANK_PAYMENT_OFFER_STAGGER_DELAY_STEP_SEC}
          value={delaySec}
          valueText={`${delaySec} s`}
        />
      </Row>
      {contacts.length > 0 && (
        <Row gap="$xs" flexWrap="wrap" alignItems="stretch">
          {contacts.map((c) => {
            const k = BF.getOfferContactKey(c);
            const i = keys.indexOf(k);
            return (
              <OfferContactTile
                key={k}
                c={c}
                order={i === -1 ? null : i + 1}
                t={t}
                onToggle={() =>
                  setEditedKeys(
                    keys.includes(k)
                      ? keys.filter((x) => x !== k)
                      : [...keys, k],
                  )
                }
              />
            );
          })}
        </Row>
      )}
      <Err e={status} />
    </Sheet>
  );
}

/** Edits fields of a scanned bank QR; Confirm keeps them for the review. */
export function BankPaymentEditScreen() {
  const route = { kind: "bankPaymentEdit" } as const;
  const setEdits = LR.useAtomSet(BankAtoms.bankPaymentEditsAtom);
  const payment = useScanned();
  const confirmed = useConfirmed(payment);
  if (!payment) return toUp;
  return (
    <AppScreen route={route}>
      <BankPaymentFieldsForm
        payment={payment}
        initial={confirmed ?? BF.createDraftFields(payment)}
        onConfirm={(f) => {
          setEdits({ confirmed: f, draft: null, payload: payment.payload });
          Nav.goBack(route);
        }}
      />
    </AppScreen>
  );
}

/** Manual bank payment entry: currency picks format; Confirm opens it for review. */
export function BankPaymentNewScreen() {
  const route = { kind: "bankPaymentNew" } as const;
  const { replace } = Nav.useNavigate();
  const setPayload = LR.useAtomSet(BankAtoms.bankPaymentPayloadAtom);
  const setEdits = LR.useAtomSet(BankAtoms.bankPaymentEditsAtom);
  const [cc, setCc] = React.useState<PP.BankPaymentOfferCurrency>("CZK");
  const [typed, setTyped] = React.useState<BF.BankPaymentFields | null>(null);
  const payment = React.useMemo(() => PP.createBlankBankPayment(cc), [cc]);
  const onCurrency = (code: string, fields: BF.BankPaymentFields) => {
    if (!PP.isBankPaymentOfferCurrency(code) || code === cc) return;
    const next = BF.createDraftFields(PP.createBlankBankPayment(code));
    const carried = Object.entries(fields).filter(
      ([k, v]) => k !== "CC" && k in next && v,
    );
    setTyped(
      carried.length ? { ...next, ...Object.fromEntries(carried) } : null,
    );
    setCc(code);
  };
  return (
    <AppScreen route={route}>
      <BankPaymentFieldsForm
        key={cc}
        payment={payment}
        initial={typed ?? BF.createDraftFields(payment)}
        touched={typed !== null}
        currency={{ value: cc, onChange: onCurrency }}
        onConfirm={(_f, built) => {
          setEdits(null);
          setPayload(built.payload);
          replace(BANK_PAYMENT);
        }}
      />
    </AppScreen>
  );
}

function BankPaymentFieldsForm(p: {
  payment: PP.BankPayment;
  initial: BF.BankPaymentFields;
  touched?: boolean;
  currency?: {
    value: PP.BankPaymentOfferCurrency;
    onChange: (c: string, f: BF.BankPaymentFields) => void;
  };
  onConfirm: (f: BF.BankPaymentFields, built: PP.BankPayment) => void;
}) {
  const { t } = useTranslation();
  const [fields, setFields] = React.useState(p.initial);
  const [touched, setTouched] = React.useState(p.touched ?? false);
  const { error, payment: built } = BF.applyBankPaymentEdits(p.payment, fields);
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
  return (
    <Sheet>
      {amountText && (
        <DisplayAmount amount={amountText} testID="bank-payment-amount" />
      )}
      <Stack gap="$md">
        {p.currency && (
          <UI.SelectField
            label={t("spdPaymentCurrency")}
            value={p.currency.value}
            options={PP.BANK_PAYMENT_OFFER_CURRENCIES.map((c) => ({
              label: c,
              value: c,
            }))}
            onValueChange={(c) => p.currency?.onChange(c, fields)}
          />
        )}
        {keys.map((k) => {
          const shared = {
            label: t(BF.getFieldLabelKey(p.payment.format, k)),
            testID: `bank-payment-field-${k}`,
            ...(shown?.field === k ? { error: t(shown.key) } : {}),
          };
          return k === "DT" ? (
            <UI.DateTimeField
              key={k}
              {...shared}
              mode="date"
              placeholder={t("spdPaymentDueDateNone")}
              clearLabel={t("spdPaymentDueDateClear")}
              confirmLabel={t("done")}
              value={BF.toDateInputValue(fields[k] ?? "")}
              onChangeText={(v) => update(k, BF.fromDateInputValue(v))}
            />
          ) : (
            <UI.TextField
              key={k}
              id={`bank-payment-field-${k}`}
              {...shared}
              inputMode={k === "AM" ? "decimal" : undefined}
              value={fields[k] ?? ""}
              onChangeText={(v) => update(k, v)}
              trailing={k === "AM" ? (fields["CC"] ?? "") : undefined}
              autoFocus={k === "AM" && !fields[k]}
            />
          );
        })}
        {shown?.field === null && <Err e={t(shown.key)} />}
      </Stack>
      <B
        testID="bank-payment-edit-confirm"
        disabled={!built}
        onPress={() => built && p.onConfirm(fields, built)}
      >
        {t("spdPaymentEditConfirm")}
      </B>
    </Sheet>
  );
}

const TONES: Record<OfferStatus, UI.Tone> = {
  ...Labels.bankPaymentOfferStatusTones,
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
const cidOf = (m: AT.LocalNostrMessage) => m.contactId;
const oidOf = (m: AT.LocalNostrMessage) =>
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
  entry: Entries.BankPaymentOfferEntry | null,
  isMine: boolean,
  nowSec: number,
): readonly [I18nKey, I18nKey, I18nKey, boolean?] | null => {
  if (
    !entry ||
    PP.isBankPaymentOfferExpired(entry.info, entry.message.createdAtSec, nowSec)
  )
    return [
      "bankPaymentOfferExpiredTitle",
      "bankPaymentOfferExpiredDescription",
      "close",
    ];
  if (isMine) return null;
  if (entry.info.status === "canceled" && (entry.info.bankPaidAtSec ?? 0) > 0)
    return [
      "bankPaymentOfferRejectedTitle",
      "bankPaymentOfferRejectedDescription",
      "chatImageBackToChat",
      true,
    ];
  if (entry.info.status === "accepted_by_other")
    return [
      "bankPaymentOfferStatusAcceptedByOther",
      "bankPaymentOfferAcceptedByOther",
      "close",
    ];
  if (entry.info.status === "canceled")
    return [
      "bankPaymentOfferCanceledTitle",
      "bankPaymentOfferCanceledDescription",
      "close",
    ];
  return null;
};

const OfferAmt = ({
  info,
  fallback,
}: {
  info: PP.BankPaymentOfferInfo;
  fallback: string;
}) => (
  <C gap="$xs">
    <DisplayAmount
      amount={info.amountSat ?? fallback}
      testID="bank-payment-amount"
    />
    {info.currency !== null && (
      <Pill size="sm" label={info.currency} testID="bank-payment-currency" />
    )}
  </C>
);

const ProgressBar = ({
  status,
  t,
}: {
  status: PP.BankOfferStatus;
  t: Translate;
}) => {
  const done = RANK[status] ?? 1;
  return (
    <Stack gap="$xs" width="100%">
      <UI.Progress
        accessibilityLabel={t("bankPaymentOfferProgressTitle")}
        segments={STEPS.length}
        value={done}
        max={STEPS.length}
      />
      <Row gap="$xs" alignItems="flex-start">
        {STEPS.map((k, i) => (
          <Tx
            key={k}
            flex={1}
            variant="caption"
            bold
            textAlign="center"
            color={i < done ? "$colorSubtle" : "$colorMuted"}
          >
            {t(k)}
          </Tx>
        ))}
      </Row>
    </Stack>
  );
};

/** One proxy payment offer as its offerer or one of its payers follows it. */
export function BankPaymentOfferScreen() {
  const route = Nav.useRoute("bankPaymentOffer");
  const offers = LR.useAtomValue(OfferAtoms.bankPaymentOfferMessagesAtom);
  const chat = Nav.useRouteItem("bankPaymentOffer", "id", offers, cidOf);
  const offer = Nav.useRouteItem("bankPaymentOffer", "offerId", offers, oidOf);
  if (!route || chat._tag === "NotFound" || offer._tag === "NotFound")
    return (
      <Redirect
        href={routePath((route && upOf(route)) ?? { kind: "contacts" })}
      />
    );
  if (chat._tag === "Loading" || offer._tag === "Loading") return null;
  return (
    <OfferDetail
      route={route}
      chatId={chat.value.contactId}
      offerId={oidOf(offer.value)}
    />
  );
}

interface OfferCtx {
  route: RouteOf<"bankPaymentOffer">;
  chatId: string;
  offerId: string;
  entries: readonly Entries.BankPaymentOfferEntry[];
  entry: Entries.BankPaymentOfferEntry;
  contacts: readonly AT.ContactRowLike[];
  ownPubkey: string | null;
  amountText: string;
  requester: string;
  nowSec: number;
  err: string | null;
  setErr: (e: string | null) => void;
  t: Translate;
  flight: ReturnType<typeof useFlight>;
  respond: (
    m: AT.LocalNostrMessage,
    s: PP.BankOfferStatus,
    o?: Parameters<
      ReturnType<typeof useBankOfferCommands>["respondToBankPaymentOffer"]
    >[2],
  ) => Promise<boolean>;
  act: (
    id: string,
    key: I18nKey,
    fn: () => Promise<void>,
    o?: BtnP & { lock?: string },
  ) => React.ReactNode;
  timer: (rem: number) => React.ReactNode;
  contactOf: (id: string) => AT.ContactRowLike | undefined;
  remOf: (e: Entries.BankPaymentOfferEntry) => number | null;
}

function OfferDetail({
  route,
  chatId,
  offerId,
}: {
  route: RouteOf<"bankPaymentOffer">;
  chatId: string;
  offerId: string;
}) {
  const { t } = useTranslation();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { respondToBankPaymentOffer } = useBankOfferCommands();
  const contacts = LR.useAtomValue(contactsAtom);
  const ownPubkey = LR.useAtomValue(Session.currentPubkeyAtom);
  const offerMessages = LR.useAtomValue(
    OfferAtoms.bankPaymentOfferMessagesAtom,
  );
  const flight = useFlight();
  const [err, setErr] = React.useState<string | null>(null);
  useObserveOpenOffer(offerId);

  const entries = React.useMemo(
    () => Entries.findOfferEntries(offerMessages, offerId),
    [offerMessages, offerId],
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
      .sort(Entries.compareEntries)
      .at(-1) ??
    [...entries].sort(Entries.compareEntries).at(-1) ??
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

  const respond: OfferCtx["respond"] = async (m, s, o) => {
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
          Math.max(exp, nowSeconds()) + PP.BANK_PAYMENT_OFFER_EXTENSION_SEC,
        extensionSec: PP.BANK_PAYMENT_OFFER_EXTENSION_SEC,
        withPush: true,
      });
  };
  const act: OfferCtx["act"] = (id, key, fn, o) => {
    const { lock, ...rest } = o ?? {};
    const busy = flight.isBusy(id);
    return (
      <B
        key={id}
        testID={tid(id)}
        loading={busy}
        disabled={lock ? flight.isBusy(lock) : busy}
        onPress={() => void flight.run(id, fn, lock)}
        {...rest}
      >
        {t(key)}
      </B>
    );
  };
  const timer = (rem: number) => (
    <Row gap="$xs" justifyContent="center" alignItems="center">
      <Tx bold color="$colorSubtle">
        {Labels.formatRemainingTime(rem, t)}
      </Tx>
      {act("extend", "bankPaymentOfferExtendOneMinute", onExtend, {
        size: "sm",
        variant: "secondary",
        disabled: rem <= 0 || flight.isBusy("extend"),
        "aria-label": t("bankPaymentOfferNeedMoreTime"),
      })}
    </Row>
  );
  const contactOf = (id: string) =>
    contacts.find((c) => (c.id ?? "").trim() === id.trim());
  const amountText = entry?.info.amountSat
    ? formatDisplayedAmountText(entry.info.amountSat)
    : (entry?.info.amountText ?? "");
  const requester =
    (entry && (contactOf(entry.message.contactId)?.name ?? "").trim()) ||
    t("unknownContactTitle");
  const remOf = (e: Entries.BankPaymentOfferEntry) => {
    const exp = PP.bankPaymentOfferExpiresAtSec(e.info, e.message.createdAtSec);
    return exp === null ? null : exp - nowSec;
  };
  const closed = getClosed(entry, isMine, nowSec);
  const body = closed ? (
    <>
      <C gap="$md" paddingVertical="$xl">
        <H s={t(closed[0])} />
        {closed[3] && entry && (
          <OfferAmt info={entry.info} fallback={amountText} />
        )}
        <M c s={fmt(t, closed[1], requester)} />
      </C>
      <B testID={tid("close")} onPress={close}>
        {t(closed[2])}
      </B>
    </>
  ) : !entry ? null : isMine && active ? (
    <OffererView
      ctx={{
        route,
        chatId,
        offerId,
        entries,
        entry,
        contacts,
        ownPubkey,
        amountText,
        requester,
        nowSec,
        err,
        setErr,
        t,
        flight,
        respond,
        act,
        timer,
        contactOf,
        remOf,
      }}
      active={active}
    />
  ) : (
    <PayerView
      ctx={{
        route,
        chatId,
        offerId,
        entries,
        entry,
        contacts,
        ownPubkey,
        amountText,
        requester,
        nowSec,
        err,
        setErr,
        t,
        flight,
        respond,
        act,
        timer,
        contactOf,
        remOf,
      }}
    />
  );
  return (
    <AppScreen route={route} onBack={close}>
      <Sheet>{body}</Sheet>
    </AppScreen>
  );
}

function OffererView({
  ctx,
  active,
}: {
  ctx: OfferCtx;
  active: Entries.BankPaymentOfferEntry;
}) {
  const {
    t,
    entries,
    contacts,
    ownPubkey,
    offerId,
    chatId,
    amountText,
    flight,
    respond,
    act,
    timer,
    contactOf,
    remOf,
    err,
  } = ctx;
  const wallet = useWalletCommands();
  const pictures = useNostrPictureByNpub();
  const [confirmCancel, setConfirmCancel] = React.useState(false);
  const rem = remOf(active);
  const canSettle = active.info.status === "bank_paid";
  const canCancel = !["settled", "canceled"].includes(active.info.status);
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
        .find((c) => c.offerId === offerId)
    : undefined;
  const queued = rec
    ? Entries.queuedBankPaymentOfferRecipients(rec, contacts, entries)
    : [];
  const [cTitle, cBody, cBtn]: readonly [I18nKey, I18nKey, I18nKey] = canSettle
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
    c: AT.ContactRowLike | null | undefined,
    st: OfferStatus,
    label: string,
  ) => {
    const name = (c?.name ?? "").trim() || t("unknownContactTitle");
    return (
      <LRw
        key={key}
        testID={tid(`recipient-${st}`)}
        leading={
          <UI.Avatar
            name={name}
            uri={
              contactPictureUrl(
                normalizeNpubIdentifier(c?.npub ?? ""),
                pictures,
              ) ?? undefined
            }
          />
        }
        title={name}
        trailing={<PillBox label={label} tone={TONES[st]} />}
      />
    );
  };
  return (
    <>
      <C gap="$sm">
        <OfferAmt info={active.info} fallback={amountText} />
        <ProgressBar status={active.info.status} t={t} />
        {rem !== null && timer(rem)}
        {acc && (
          <M
            c
            s={
              accName
                ? fmt(t, "bankPaymentOfferProgressAcceptedByName", accName)
                : t("bankPaymentOfferProgressAcceptedInfo")
            }
          />
        )}
      </C>
      <Stack gap="$xs">
        {entries.map((e) =>
          row(
            e.message.contactId,
            contactOf(e.message.contactId),
            e.info.status,
            Labels.getBankPaymentOfferStatusLabel(e.info.status, false, t),
          ),
        )}
        {queued.map(({ contact, peer }) =>
          row(peer, contact, "queued", t("bankPaymentOfferStatusQueued")),
        )}
      </Stack>
      <PaymentConfirmation chatId={chatId} offerId={offerId} />
      {canSettle &&
        act(
          "settle",
          "bankPaymentOfferSettle",
          async () => {
            await wallet?.().settleBankPaymentOffer(active.message);
          },
          { icon: "Check" },
        )}
      {canCancel && (
        <B
          variant="secondary"
          icon="X"
          disabled={flight.isBusy("cancel")}
          testID={tid("cancel")}
          onPress={() => setConfirmCancel(true)}
        >
          {t(cBtn)}
        </B>
      )}
      <Err e={err} />
      <Confirm
        open={confirmCancel}
        off={() => setConfirmCancel(false)}
        title={t(cTitle)}
        desc={t(cBody)}
        ok={t(cBtn)}
        no={t("back")}
        danger
        tid={tid("cancel-confirm")}
        onOk={() => (
          setConfirmCancel(false),
          void flight.run("cancel", async () => {
            await respond(active.message, "canceled");
          })
        )}
      />
    </>
  );
}

function PayerView({ ctx }: { ctx: OfferCtx }) {
  const {
    route,
    chatId,
    offerId,
    entry,
    amountText,
    requester,
    t,
    flight,
    respond,
    act,
    timer,
    remOf,
    err,
    setErr,
  } = ctx;
  const copyText = useCopyText();
  const [showRows, setShowRows] = React.useState(false);
  const { status } = entry.info;
  const rem = remOf(entry);
  const intro = (
    <C gap="$sm" width="100%">
      <Tx variant="title" textAlign="center">
        {fmt(t, "bankPaymentOfferRequestedBy", requester)}
      </Tx>
      <OfferAmt info={entry.info} fallback={amountText} />
      <ProgressBar status={status} t={t} />
    </C>
  );
  if (status === "offered" && entry.message.direction === "in") {
    const ans = (s: "accepted" | "declined") => async () => {
      if ((await respond(entry.message, s)) && s === "declined")
        Nav.goBack(route);
    };
    return (
      <>
        <C gap="$md">
          {intro}
          {timer(rem ?? 0)}
        </C>
        <Err e={err} />
        <Stack gap="$sm">
          {act("accept", "bankPaymentOfferAccept", ans("accepted"), {
            lock: "a",
          })}
          {act("decline", "decline", ans("declined"), {
            lock: "a",
            variant: "secondary",
          })}
        </Stack>
      </>
    );
  }
  const payment = entry.info.spdPayload
    ? PP.tryParseBankPayment(entry.info.spdPayload)
    : null;
  if (!payment && status !== "accepted" && status !== "bank_paid")
    return <UI.EmptyState title={t("spdPaymentInvalid")} />;
  if (status === "bank_paid")
    return (
      <>
        <C gap="$md">
          <H s={t("bankPaymentOfferWaitingForSatsTitle")} />
          <OfferAmt info={entry.info} fallback={amountText} />
          <ProgressBar status={status} t={t} />
        </C>
        <PaymentConfirmation
          chatId={chatId}
          offerId={offerId}
          entry={entry}
          onError={setErr}
        />
        <C gap="$md">
          <M
            c
            s={fmt(t, "bankPaymentOfferWaitingForSatsDescription", requester)}
          />
          {rem !== null && timer(rem)}
        </C>
        <Err e={err} />
      </>
    );
  if (!payment)
    return (
      <C gap="$md">
        {intro}
        <M
          c
          s={fmt(t, "bankPaymentOfferDescriptionAcceptedIncoming", amountText)}
        />
        {rem !== null && timer(rem)}
      </C>
    );
  const canPay =
    status === "bank_details_sent" && entry.message.direction === "in";
  const openBank = async (fn: (spd: string) => Promise<void>) => {
    const spd = (entry.info.spdPayload ?? "").trim();
    if (!spd) return;
    setErr(null);
    await fn(spd).catch((e: unknown) => setErr(openErr(e, t)));
  };
  return (
    <>
      <C gap="$xs">
        {intro}
        {rem !== null && timer(rem)}
      </C>
      <C>
        <UI.QRCode
          value={(entry.info.spdPayload ?? "").trim()}
          accessibilityLabel={t("bankPaymentOfferQr")}
        />
      </C>
      {act(
        "paid",
        "bankPaymentOfferMarkPaid",
        async () => {
          if (status === "bank_details_sent")
            await respond(entry.message, "bank_paid");
        },
        { icon: "Check", disabled: !canPay || flight.isBusy("paid") },
      )}
      <B
        variant="secondary"
        icon={showRows ? "ChevronUp" : "ChevronDown"}
        aria-expanded={showRows}
        onPress={() => setShowRows((v) => !v)}
      >
        {t("bankPaymentOfferDetails")}
      </B>
      {showRows && (
        <SpdRows
          rows={Entries.buildPaymentRows(payment, t)}
          tid="bank-payment-fields"
          t={t}
          onCopy={(v) => void copyText(v)}
        />
      )}
      <Row gap="$sm">
        {act(
          "open-in-bank",
          "spdPaymentOpenInBank",
          () => openBank(Spd.openSpdPaymentInBank),
          { flex: 1, variant: "secondary", icon: "Landmark" },
        )}
        {act(
          "share-jpg",
          "spdPaymentOpenWithJpg",
          () => openBank(Spd.shareSpdPaymentQrJpeg),
          { flex: 1, variant: "secondary", icon: "Share2" },
        )}
      </Row>
      <Err e={err} />
    </>
  );
}

function PaymentConfirmation(p: {
  chatId: string;
  offerId: string;
  entry?: Entries.BankPaymentOfferEntry;
  onError?: (msg: string | null) => void;
}) {
  const { t } = useTranslation();
  const offers = LR.useAtomValue(OfferAtoms.bankPaymentOfferMessagesAtom);
  const chat = LR.useAtomValue(chatMessagesAtom(p.chatId));
  const c = React.useMemo(
    () => Entries.findPaymentConfirmation(offers, chat, p.chatId, p.offerId),
    [chat, offers, p.chatId, p.offerId],
  );
  const reg = React.useContext(LR.RegistryContext);
  const key = `${LR.useAtomValue(Session.currentPubkeyAtom)}\n${p.offerId}`;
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
    const Bubble = isPrivatePdfPayload(c.payload)
      ? PrivateFileBubble
      : PrivateImageBubble;
    return (
      <C gap="$sm" width="100%">
        <Tx bold>{t("bankPaymentOfferConfirmation")}</Tx>
        <Bubble
          payload={c.payload}
          rumorId={(c.message.rumorId ?? "").trim() || null}
          shown
        />
      </C>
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
  entry: Entries.BankPaymentOfferEntry;
  onError: (msg: string | null) => void;
  guardKey: string;
  setGuard: (add: boolean) => void;
}) {
  const { t } = useTranslation();
  const actions = useChatActions(
    p.chatId,
    useChatContactById(p.chatId),
    LR.useAtomValue(chatMessagesAtom(p.chatId)),
    noop,
  );
  const [pending, setPending] = React.useState<{
    name: string;
    uri: string | null;
  } | null>(null);
  const reg = React.useContext(LR.RegistryContext);
  const attaching = LR.useAtomValue(confirmingAtom).has(p.guardKey);
  const attach = async (file: StagedFile) => {
    const already = Entries.findPaymentConfirmation(
      reg.get(OfferAtoms.bankPaymentOfferMessagesAtom),
      reg.get(chatMessagesAtom(p.chatId)),
      p.chatId,
      p.offerId,
    );
    if (reg.get(confirmingAtom).has(p.guardKey) || already)
      return releaseStagedFile(file);
    const rej = getChatAttachmentRejection(file);
    if (rej) return (releaseStagedFile(file), p.onError(t(rej)));
    p.onError(null);
    p.setGuard(true);
    setPending({ name: file.name, uri: file.previewUri });
    let sent = false;
    try {
      sent = await actions.sendFileReply(file, p.entry.message);
    } finally {
      releaseStagedFile(file);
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
    (f) => {
      if (f[0]) void attach(f[0]);
    },
  );
  if (pending)
    return (
      <C gap="$sm" width="100%">
        <Tx bold>{t("bankPaymentOfferConfirmation")}</Tx>
        {pending.uri ? (
          <UI.ImageAttachment
            uri={pending.uri}
            accessibilityLabel={t("bankPaymentOfferConfirmation")}
            errorLabel={t("chatImageLoadFailed")}
          />
        ) : (
          <UI.FileAttachment name={pending.name} />
        )}
      </C>
    );
  return (
    <>
      {picker.sheet}
      <B
        icon="ImagePlus"
        loading={attaching}
        testID={tid("attach-confirmation")}
        onPress={picker.pick}
      >
        {t("bankPaymentOfferAttachConfirmation")}
      </B>
    </>
  );
}
