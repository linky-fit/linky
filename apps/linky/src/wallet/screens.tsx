import * as LSH from "@linky-fit/linkshu";
import {
  TransactionId,
  type ContactId,
  type TransactionRecord,
} from "@linky-fit/linksync";
import { useLiveValue } from "@linky-fit/linksync/react";
import {
  useAtom,
  useAtomSet,
  useAtomSuspense,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import * as ManualPay from "@linky-fit/linky-core/lib/manualPayTarget";
import { isSpellingOf } from "@linky-fit/linky-core/lib/mintSpelling";
import {
  historyEntryTime,
  type HistoryEntry,
} from "@linky-fit/linky-core/lib/onchainTransferHistory";
import * as OnchainLib from "@linky-fit/linky-core/lib/onchainTransfers";
import { formatRecurringAmountText } from "@linky-fit/linky-core/lib/recurringAmount";
import { describeRecurringInterval } from "@linky-fit/linky-core/lib/recurringPaymentDisplay";
import {
  readRepeatablePayment,
  type TransactionItem,
} from "@linky-fit/linky-core/lib/transactionHistory";
import { useContactSummaries } from "@linky-fit/linky-core/react/contacts/useContactSummaries";
import { useContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import * as Disp from "@linky-fit/linky-core/react/displayAmounts";
import { useSendChatMessage } from "@linky-fit/linky-core/react/messages/useSendChatMessage";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import * as Shell from "@linky-fit/linky-core/react/shell";
import { useTransactionsRepository } from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useRememberFirstPayment } from "@linky-fit/linky-core/react/wallet/paymentUi";
import * as KeypadHook from "@linky-fit/linky-core/react/wallet/useAmountInputKeypad";
import { useContactPaymentRequest } from "@linky-fit/linky-core/react/wallet/useContactPaymentRequest";
import { useContactPayMethod } from "@linky-fit/linky-core/react/wallet/useContactPayMethod";
import { useContactPayments } from "@linky-fit/linky-core/react/wallet/useContactPayments";
import { useLightningFeeProbe } from "@linky-fit/linky-core/react/wallet/useLightningFeeProbe";
import * as OnchainHooks from "@linky-fit/linky-core/react/wallet/useOnchainTransfers";
import * as PayDrafts from "@linky-fit/linky-core/react/wallet/usePaymentDrafts";
import * as RecOrders from "@linky-fit/linky-core/react/wallet/useRecurringPaymentOrders";
import { useTopupInvoice } from "@linky-fit/linky-core/react/wallet/useTopupFlow";
import * as TxHist from "@linky-fit/linky-core/react/wallet/useTransactionHistory";
import * as Inv from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { usePaymentLog } from "@linky-fit/linky-core/react/wallet/useWalletStorage";
import * as ContactsState from "@linky-fit/linky-core/state/contacts/readModel";
import { chatSendBusyAtom } from "@linky-fit/linky-core/state/messages/chat";
import { chatWritesAtom } from "@linky-fit/linky-core/state/messages/chatWrites";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import * as Sess from "@linky-fit/linky-core/state/session/session";
import * as Scan from "@linky-fit/linky-core/state/shell/scan";
import * as CPay from "@linky-fit/linky-core/state/wallet/contactPay";
import { defaultMintAtom } from "@linky-fit/linky-core/state/wallet/defaultMint";
import { onchainSendPrefillAtom } from "@linky-fit/linky-core/state/wallet/onchainTransfers";
import { walletOpRunningAtom } from "@linky-fit/linky-core/state/wallet/opQueue";
import * as Prefs from "@linky-fit/linky-core/state/wallet/prefs";
import { recurringPaymentPrefillAtom } from "@linky-fit/linky-core/state/wallet/recurring";
import { formatDisplayAmountText } from "@linky-fit/linky-core/utils/displayAmounts";
import * as Fmt from "@linky-fit/linky-core/utils/formatting";
import { normalizeMintUrl } from "@linky-fit/linky-core/utils/mint";
import { normalizeNpubIdentifier } from "@linky-fit/linky-core/utils/nostrNpub";
import { optimizeCaseInsensitiveQrPayload } from "@linky-fit/linky-core/utils/qrPayload";
import * as RecvMethod from "@linky-fit/linky-core/utils/receiveMethod";
import * as RP from "@linky-fit/recurring-payment";
import * as UI from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { memo, useCallback, useMemo, useRef, useState } from "react";
import type { Dispatch, ReactElement, ReactNode, SetStateAction } from "react";
import { Keyboard } from "react-native";
import { readClipboardText, useCopyText } from "../contacts/clipboard";
import { AppScreen } from "../navigation/AppScreen";
import * as Nav from "../navigation/navigate";
import { routePath, upOf } from "../navigation/routes";
import { ScanButton } from "../scan/ScanButton";
import * as H from "./hooks";
import { OnchainTransferRow } from "./onchain/OnchainParts";
import { ContactSummaryAvatar } from "./recurring/RecurringPaymentScreens";
import { useLinkshuCommands } from "./useLinkshuCommands";

const {
  Amount,
  Avatar,
  Button,
  ContactRow,
  EmptyState,
  GroupedSectionRow,
  Icon,
  IconButton,
  Keypad,
  ListRow,
  LoadingState,
  Notice,
  Pill,
  Pressable,
  QRCode,
  Row,
  Section,
  Stack,
  Text,
  TextField,
  VirtualList,
} = UI;
const noop = () => {};
const nil = () => null;
const NOTE_MAX = 140;
const NO_CHAT_UI = {
  attachedListing: null,
  chatDraft: "",
  clearAttachedListing: noop,
  replyContext: null,
  readReplyContext: nil,
  setReplyContext: noop,
  setChatDraft: noop,
  triggerChatScrollToBottom: noop,
  privateImages: null,
};

const Ghost = (p: {
  icon?: UI.IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
  tooltip?: string;
  alignSelf?: "flex-start" | undefined;
}) => (
  <Button
    variant="ghost"
    size="sm"
    icon={p.icon}
    disabled={p.disabled}
    testID={p.testID}
    tooltip={p.tooltip}
    alignSelf={p.alignSelf}
    onPress={p.onPress}
  >
    {p.label}
  </Button>
);
const FormBox = ({ children }: { children: ReactNode }) => (
  <Stack
    gap="$md"
    flexGrow={1}
    width="100%"
    maxWidth="$form"
    alignSelf="center"
    $wide={{ justifyContent: "center" }}
  >
    {children}
  </Stack>
);
const Muted = (p: { children: ReactNode; lines?: number; testID?: string }) => (
  <Text
    color="$colorMuted"
    textAlign="center"
    {...(p.lines !== undefined ? { numberOfLines: p.lines } : {})}
    testID={p.testID}
  >
    {p.children}
  </Text>
);
const Err = ({ title, desc }: { title: string; desc?: string }) => (
  <Notice tone="danger" title={title} description={desc} />
);
const TargetHead = (p: {
  name: string;
  uri: string | null;
  title?: ReactNode;
  children?: ReactNode;
}) => (
  <Stack alignItems="center" gap="$xs">
    <Avatar name={p.name} uri={p.uri ?? undefined} size="md" />
    {p.title}
    {p.children}
  </Stack>
);
const QrCopy = (p: {
  value: string;
  onCopy: () => void;
  label?: string;
  secondary?: boolean;
  qrTestID?: string;
  tourTarget?: string;
}) => {
  const { t } = useTranslation();
  const target = UI.useTourTarget(p.tourTarget);
  const qr = (
    <QRCode
      testID={p.qrTestID}
      value={p.value}
      accessibilityLabel={t("copy")}
      onPress={p.onCopy}
    />
  );
  return (
    <Stack gap="$lg">
      {p.tourTarget ? <Stack ref={target}>{qr}</Stack> : qr}
      {p.label ? (
        <Text variant="label" color="$colorSubtle" textAlign="center">
          {p.label}
        </Text>
      ) : null}
      <Button
        variant={p.secondary ? "secondary" : undefined}
        icon="Copy"
        testID="topup-invoice-copy"
        onPress={p.onCopy}
      >
        {t("copy")}
      </Button>
    </Stack>
  );
};

export function UnitCyclePressable(p: {
  children: ReactNode;
  cycles?: boolean | undefined;
  accessibilityLabel?: string | undefined;
  testID?: string | undefined;
}) {
  const { t } = useTranslation();
  const { allowedDisplayCurrencies, cycleDisplayCurrency } =
    Disp.useDisplayCurrencyCycle();
  const frame = {
    alignSelf: "center",
    maxWidth: "100%",
    "aria-label": p.accessibilityLabel,
    testID: p.testID,
  } as const;
  if (!(p.cycles ?? true) || allowedDisplayCurrencies.length <= 1)
    return <Stack {...frame}>{p.children}</Stack>;
  return (
    <Pressable
      {...frame}
      tooltip={t("unitCycleAction")}
      onPress={cycleDisplayCurrency}
    >
      {p.children}
    </Pressable>
  );
}

export function DisplayAmount(p: {
  amount: number | string;
  cycles?: boolean | undefined;
  typedValue?: string | null | undefined;
  caption?: string | undefined;
  size?: UI.AmountProps["size"];
  accessibilityLabel?: string | undefined;
  testID?: string | undefined;
}) {
  const { lang } = useTranslation();
  const { formatDisplayedAmountParts } = Disp.useDisplayAmounts();
  const typed = p.typedValue ?? null;
  let amt: { value: string; unit?: string };
  if (typeof p.amount === "string") {
    amt = { value: p.amount };
  } else {
    const parts = formatDisplayedAmountParts(p.amount);
    const num =
      typed === null
        ? `${parts.approxPrefix}${parts.amountText}`
        : `${Number(typed) > 0 ? parts.approxPrefix : ""}${lang === "en" ? typed : typed.replace(".", ",")}`;
    amt = { value: num, unit: parts.unitLabel };
  }
  return (
    <UnitCyclePressable
      cycles={p.cycles ?? typeof p.amount === "number"}
      accessibilityLabel={p.accessibilityLabel}
      testID={p.testID}
    >
      <Amount {...amt} caption={p.caption} size={p.size ?? "md"} />
    </UnitCyclePressable>
  );
}

export function PaymentNoteInput(p: {
  disabled?: boolean;
  maxLength?: number;
  onChange: (v: string) => void;
  value: string;
}) {
  const { t } = useTranslation();
  return (
    <TextField
      testID="payment-note"
      label={t("paymentNoteLabel")}
      hideLabel
      placeholder={t("paymentNotePlaceholder")}
      value={p.value}
      onChangeText={p.onChange}
      maxLength={Math.min(p.maxLength ?? NOTE_MAX, NOTE_MAX)}
      textAlign="center"
      borderRadius="$pill"
      autoComplete="off"
      autoCapitalize="sentences"
      enterKeyHint="done"
      disabled={p.disabled}
    />
  );
}

export function AmountKeypad(p: {
  amount: string;
  input: KeypadHook.AmountInput;
  disabled?: boolean;
  below?: ReactNode;
}) {
  const { t } = useTranslation();
  const { displayUnit } = Disp.useDisplayAmounts();
  return (
    <>
      <Stack
        flexGrow={1}
        justifyContent="center"
        gap="$md"
        $wide={{ flexGrow: 0 }}
      >
        <Stack testID="amount-display" paddingVertical="$xl">
          <DisplayAmount
            amount={H.parsePositiveSat(p.amount)}
            typedValue={p.input.inputDisplayValue}
            size="lg"
          />
        </Stack>
        {p.below}
      </Stack>
      <Keypad
        accessibilityLabel={`${t("payAmount")} (${displayUnit})`}
        decimal={p.input.decimalKeyEnabled}
        disabled={p.disabled}
        onKeyPress={p.input.onKeyPress}
        labels={{
          clear: t("clearForm"),
          decimal: t("decimalPoint"),
          delete: t("delete"),
        }}
      />
    </>
  );
}

function AvailableBtn(p: {
  balance: number;
  onFill: () => void;
  alignSelf?: "flex-start";
}) {
  const { t } = useTranslation();
  const label = `${t("availablePrefix")} ${Disp.useDisplayAmounts().formatDisplayedAmountText(p.balance)}`;
  return (
    <Ghost
      label={label}
      disabled={p.balance <= 0}
      alignSelf={p.alignSelf}
      onPress={p.onFill}
    />
  );
}

function FeeHint({ amountSat }: { amountSat: number }) {
  const { lang, t } = useTranslation();
  const mint = LSH.planSendMint({
    balances: Inv.useWalletInventory().balances.perMint,
    amount: amountSat,
    isPreferredMint: isSpellingOf(useAtomValue(defaultMintAtom)),
  });
  const fee = useLightningFeeProbe(
    useLinkshuCommands()?.probeLightningFee ?? null,
    mint,
  );
  if (typeof fee === "string") return null;
  const txt = formatDisplayAmountText(
    Math.ceil((amountSat * fee.percent) / 100),
    { displayCurrency: "sat", fiatRates: null, lang },
  );
  return (
    <Text
      variant="caption"
      color="$colorMuted"
      textAlign="center"
      testID="lightning-fee-hint"
    >
      {t("payLightningFeeHint").replace("{fee}", txt)}
    </Text>
  );
}

function LnurlNotices(p: {
  error: string | null;
  loading: boolean;
  preview: LSH.LnurlPayPreview | null;
}) {
  const { t } = useTranslation();
  if (p.loading) return <LoadingState label={t("lnurlPayLoading")} />;
  if (p.error) return <Err title={t("lnurlPayLoadFailed")} desc={p.error} />;
  if (
    !p.preview?.description ||
    p.preview.minSendableSat !== p.preview.maxSendableSat
  )
    return null;
  return <Muted lines={2}>{p.preview.description}</Muted>;
}

function PayPanel(p: {
  amount: string;
  feeHint?: boolean;
  maxSat?: number;
  busy: boolean;
  header: ReactNode;
  note?:
    | { maxLength: number; onChange: (v: string) => void; value: string }
    | undefined;
  notices?: ReactNode;
  onAmountChange: Dispatch<SetStateAction<string>>;
  onSubmit: () => Promise<void>;
  submitDisabled: boolean;
  blockedReason?: string | null;
  submitIcon?: UI.IconName;
  submitLabel?: string;
  tourTarget?: string;
}) {
  const { t } = useTranslation();
  const input = KeypadHook.useAmountInputKeypad({
    amount: p.amount,
    onAmountChange: p.onAmountChange,
    displayAmounts: Disp.useDisplayAmounts(),
    readClipboardText,
  });
  const send = H.useSingleFlight(p.onSubmit);
  const target = UI.useTourTarget(p.tourTarget);
  const sat = H.parsePositiveSat(p.amount);
  const blocked =
    p.blockedReason ??
    (p.maxSat !== undefined && sat > p.maxSat
      ? t("payInsufficient")
      : undefined);
  return (
    <FormBox>
      {p.header}
      {p.notices}
      <Stack ref={target} gap="$md" flexGrow={1} $wide={{ flexGrow: 0 }}>
        <AmountKeypad
          amount={p.amount}
          input={input}
          disabled={p.busy || send.busy}
          below={
            <>
              <Stack minHeight={32} justifyContent="center" alignItems="center">
                {blocked ? (
                  <Text
                    variant="caption"
                    bold
                    color="$danger"
                    textAlign="center"
                    numberOfLines={2}
                    testID="payment-blocked-reason"
                  >
                    {blocked}
                  </Text>
                ) : p.feeHint && sat > 0 ? (
                  <FeeHint amountSat={sat} />
                ) : null}
              </Stack>
              {p.note ? <PaymentNoteInput {...p.note} /> : null}
            </>
          }
        />
        <Button
          icon={p.submitIcon ?? "HandCoins"}
          loading={p.busy || send.busy}
          disabled={p.busy || send.busy || p.submitDisabled}
          tooltip={blocked}
          testID="pay-send"
          onPress={() => void send.run()}
        >
          {p.submitLabel ?? t("paySend")}
        </Button>
      </Stack>
    </FormBox>
  );
}

export function WalletHome() {
  const topupRef = UI.useTourTarget("wallet-topup");
  const sendRef = UI.useTourTarget("wallet-send");
  const { t } = useTranslation();
  const { formatDisplayedAmountText } = Disp.useDisplayAmounts();
  const { push } = Nav.useNavigate();
  const scan = useAtomValue(Scan.scanCommandsAtom);
  const scanIsOpen = useAtomValue(Scan.scanIsOpenAtom);
  const { deferredReceives, loaded } = Inv.useWalletInventory();
  const { cashuTotalBalance } = Inv.useWalletBalance(
    useAtomValue(platformAtom).config.mainMintUrl,
  );
  const pendingOnchain = OnchainLib.unfinishedOnchainTransfers(
    OnchainHooks.useOnchainTransfers(),
  );
  const pendingTotal = deferredReceives.reduce(
    (s, { amount }) => s + amount,
    0,
  );
  const mints = [
    ...new Set(deferredReceives.map(({ mint }) => normalizeMintUrl(mint))),
  ];
  return (
    <Stack flexGrow={1} gap="$xxl" justifyContent="space-between">
      <Stack gap="$xxl">
        <Stack alignItems="center" gap="$xs" paddingTop="$xxl">
          {loaded ? (
            <DisplayAmount
              amount={cashuTotalBalance}
              accessibilityLabel={t("cashuBalance")}
              size="xl"
              testID="wallet-balance"
            />
          ) : (
            <LoadingState label={t("cashuBalance")} />
          )}
          {deferredReceives.length > 0 ? (
            <Pill
              testID="wallet-pending"
              tone="warning"
              leading={<Icon name="Clock" size="sm" color="$warningText" />}
              label={t("mintPendingAmount").replace(
                "{amount}",
                formatDisplayedAmountText(pendingTotal),
              )}
              onPress={() =>
                push(
                  mints.length === 1 && mints[0] !== undefined
                    ? { kind: "mint", id: mints[0] }
                    : { kind: "mints" },
                )
              }
            />
          ) : null}
          <Ghost
            icon="History"
            testID="wallet-history-button"
            label={t("walletHistory")}
            onPress={() => push({ kind: "walletHistory" })}
          />
        </Stack>
        {pendingOnchain.length > 0 ? (
          <Section grouped title={t("onchainTransfersInProgress")}>
            {pendingOnchain.map((tr) => (
              <OnchainTransferRow key={tr.id} transfer={tr} />
            ))}
          </Section>
        ) : null}
      </Stack>
      <Row gap="$sm">
        {[
          {
            icon: "ArrowDownRight" as const,
            id: "wallet-receive",
            ref: topupRef,
            label: t("walletReceive"),
            onPress: () => push({ kind: "topup" }),
            disabled: false,
          },
          {
            icon: "ArrowUpRight" as const,
            id: "wallet-send",
            ref: sendRef,
            label: t("walletSend"),
            onPress: () => scan?.read().openWalletScan(),
            disabled: scan === null || scanIsOpen,
          },
        ].map((b) => (
          <Button
            key={b.id}
            flex={1}
            icon={b.icon}
            minHeight="$controlLg"
            borderRadius="$pill"
            testID={b.id}
            ref={b.ref}
            onPress={b.onPress}
            disabled={b.disabled}
          >
            {b.label}
          </Button>
        ))}
      </Row>
    </Stack>
  );
}

const useContactsList = () => useAtomValue(ContactsState.contactsAtom);
type Contact = ReturnType<typeof useContactsList>[number];
const contactIdOf = (c: Contact) => c.id;
const CONTACT_PAY_ROUTE = { kind: "contactPay" } as const;

export function ContactPayScreen() {
  const { t } = useTranslation();
  const route = Nav.useRoute("contactPay");
  const contacts = useContactsList();
  const loaded = useAtomValue(ContactsState.contactsLoadedAtom);
  const contact = Nav.useRouteItem(
    "contactPay",
    "id",
    loaded ? contacts : null,
    contactIdOf,
  );
  const balance = H.useLoadedBalance();
  if (route === null || contact._tag === "NotFound")
    return (
      <Redirect
        href={routePath((route && upOf(route)) ?? { kind: "contacts" })}
      />
    );
  return (
    <AppScreen route={route}>
      {contact._tag === "Loading" || balance === null ? (
        <LoadingState label={t("loading")} />
      ) : (
        <PayContact
          key={contact.value.id}
          contact={contact.value}
          cashuBalance={balance.cashuBalance}
          cashuBalanceAfterMelt={balance.cashuBalanceAfterMelt}
        />
      )}
    </AppScreen>
  );
}

function PayContact({
  contact,
  cashuBalance,
  cashuBalanceAfterMelt,
}: {
  contact: Contact;
  cashuBalance: number;
  cashuBalanceAfterMelt: number;
}) {
  const { t } = useTranslation();
  const { push } = Nav.useNavigate();
  const setStatus = Shell.useSetStatus();
  const offerMove = H.useMintMoveOffer();
  const walletOpRunning = useAtomValue(walletOpRunningAtom);
  const payWithCashuEnabled = useAtomValue(Prefs.payWithCashuEnabledAtom);
  const intent = useAtomValue(CPay.contactPaymentIntentAtom);
  const [method, setMethod] = useAtom(CPay.contactPayMethodAtom);
  const [payAmount, setPayAmount] = useAtom(CPay.payAmountAtom);
  const setLnTarget = useAtomSet(CPay.lnAddressPayTargetAtom);
  const { setLnAddressPay } = PayDrafts.useLnAddressPayDraft();
  const [note, setNote] = useState("");
  const ln = (contact.lnAddress ?? "").trim();
  const npub = normalizeNpubIdentifier(contact.npub ?? "");
  const pic = contactPictureUrl(npub, useNostrPictureByNpub());

  useContactPayMethod({
    payWithCashuEnabled,
    routeKind: "contactPay",
    selectedContactLnAddress: ln,
    selectedContactNpub: npub ?? "",
    setContactPayMethod: setMethod,
  });
  const { paySelectedContact } = useContactPayments({
    ...Shell.usePaidOverlayCommands(),
    cashuBalance,
    contactPayMethod: method,
    contacts: useContactsList(),
    formatDisplayedAmountParts:
      Disp.useDisplayAmounts().formatDisplayedAmountParts,
    getBankPaymentOfferForSettlement: nil,
    isBankPaymentOfferCanceled: () => false,
    openChat: (id: ContactId) => push({ kind: "chat", id }),
    openLnAddressPay: (lnAddress) => {
      setLnTarget(lnAddress);
      push({ kind: "lnAddressPay" });
    },
    payAmount,
    pushToast: Shell.usePushToast(),
    rememberFirstPayment: useRememberFirstPayment(),
    reportShortfall: (s) =>
      s._tag === "NeedsMintMove"
        ? offerMove(s)
        : setStatus(t("payInsufficient")),
    respondToBankPaymentOfferWithGroupState: async () => false,
    routeKind: "contactPay",
    selectedContact: contact,
    setLnAddressPay,
    setStatus,
    t,
    walletOpRunning,
  });

  const canCashu = payWithCashuEnabled && Boolean(npub);
  const showToggle = canCashu && Boolean(ln);
  const payMethod =
    method === "lightning" || method === "cashu"
      ? method
      : canCashu
        ? "cashu"
        : "lightning";
  const lnActive = payMethod === "lightning" && ln !== "";
  const validAmount = H.parsePositiveSat(payAmount);
  const lnurl = H.useLnurlTargetPreview(
    lnActive ? ln : "",
    validAmount,
    setPayAmount,
  );
  if (intent === "request")
    return <RequestContact contact={contact} pictureUrl={pic} />;

  const noteInput =
    !lnActive || lnurl.commentAllowed > 0
      ? {
          maxLength: lnActive ? lnurl.commentAllowed : Number.MAX_SAFE_INTEGER,
          onChange: setNote,
          value: note,
        }
      : undefined;
  const invalid =
    (payMethod === "lightning" ? !ln : !canCashu) ||
    validAmount <= 0 ||
    validAmount > cashuBalanceAfterMelt ||
    lnurl.blocked;
  const methodLabel = payMethod === "lightning" ? "Lightning" : "Cashu";
  return (
    <PayPanel
      tourTarget="pay-step3"
      amount={payAmount}
      feeHint={lnActive}
      maxSat={cashuBalanceAfterMelt}
      busy={walletOpRunning}
      header={
        <TargetHead
          name={contact.name ?? ""}
          uri={pic}
          title={
            contact.name || showToggle ? (
              <Row gap="$xs">
                {contact.name ? (
                  <Text variant="title" numberOfLines={1} flexShrink={1}>
                    {contact.name}
                  </Text>
                ) : null}
                <IconButton
                  icon={payMethod === "lightning" ? "Zap" : "Bean"}
                  accessibilityLabel={methodLabel}
                  testID="contact-pay-method"
                  size="sm"
                  variant={showToggle ? "secondary" : "ghost"}
                  disabled={!showToggle}
                  tooltip={showToggle ? methodLabel : undefined}
                  onPress={() =>
                    setMethod(payMethod === "lightning" ? "cashu" : "lightning")
                  }
                />
              </Row>
            ) : null
          }
        >
          <AvailableBtn
            balance={cashuBalance}
            onFill={() => setPayAmount(String(cashuBalance))}
          />
        </TargetHead>
      }
      note={noteInput}
      notices={
        <>
          {payMethod === "cashu" && !payWithCashuEnabled ? (
            <Err title={t("payWithCashuDisabled")} />
          ) : null}
          {payMethod === "cashu" && !npub ? (
            <Err title={t("chatMissingContactNpub")} />
          ) : null}
          {payMethod === "lightning" && !ln ? (
            <Err title={t("payMissingLn")} />
          ) : null}
          {lnActive ? (
            <LnurlNotices
              error={lnurl.error}
              loading={lnurl.loading}
              preview={lnurl.preview}
            />
          ) : null}
        </>
      }
      onAmountChange={setPayAmount}
      onSubmit={() =>
        paySelectedContact({ note: noteInput ? note.trim() || null : null })
      }
      submitDisabled={invalid}
      blockedReason={lnurl.rangeError}
    />
  );
}

function RequestContact({
  contact,
  pictureUrl,
}: {
  contact: Contact;
  pictureUrl: string | null;
}) {
  const { t } = useTranslation();
  const { replace } = Nav.useNavigate();
  const setStatus = Shell.useSetStatus();
  const [payAmount, setPayAmount] = useAtom(CPay.payAmountAtom);
  const [note, setNote] = useState("");
  const chatWrites = useAtomSuspense(chatWritesAtom).value;
  const [chatSendIsBusy, setChatSendIsBusy] = useAtom(chatSendBusyAtom);
  const sendChatMessage = useSendChatMessage({
    ...NO_CHAT_UI,
    ...chatWrites,
    chatSendIsBusy,
    currentNsec: useAtomValue(Sess.currentNsecAtom),
    route: CONTACT_PAY_ROUTE,
    selectedContact: contact,
    setChatSendIsBusy,
    setStatus,
    t,
  });
  const requested = useRef(false);
  const requestContact = useContactPaymentRequest({
    currentNpub: useAtomValue(Sess.currentNpubAtom),
    leaveTo: (kind, id) => {
      requested.current = true;
      replace({ kind, id });
    },
    logPaymentEvent: usePaymentLog().logPaymentEvent,
    mainMintUrl: useAtomValue(platformAtom).config.mainMintUrl,
    payAmount,
    contactId: contact.id,
    selectedContact: contact,
    sendChatMessage,
    setStatus,
    t,
  });
  const npub = normalizeNpubIdentifier(contact.npub ?? "");
  return (
    <PayPanel
      tourTarget="pay-step3"
      amount={payAmount}
      busy={chatSendIsBusy}
      header={
        <TargetHead
          name={contact.name ?? ""}
          uri={pictureUrl}
          title={
            contact.name ? (
              <Text variant="title" numberOfLines={1}>
                {contact.name}
              </Text>
            ) : null
          }
        >
          <Muted>{t("requestPaymentHint")}</Muted>
        </TargetHead>
      }
      note={{
        maxLength: Number.MAX_SAFE_INTEGER,
        onChange: setNote,
        value: note,
      }}
      notices={npub ? null : <Err title={t("chatMissingContactNpub")} />}
      onAmountChange={setPayAmount}
      onSubmit={async () => {
        if (!requested.current)
          await requestContact({ note: note.trim() || null });
      }}
      submitDisabled={!npub || H.parsePositiveSat(payAmount) <= 0}
      submitIcon="Request"
      submitLabel={t("requestPaymentSend")}
    />
  );
}

const LN_ADDR_ROUTE = { kind: "lnAddressPay" } as const;
export function LnAddressPayScreen() {
  const target = useAtomValue(CPay.lnAddressPayTargetAtom);
  if (target === null)
    return (
      <Redirect href={routePath(upOf(LN_ADDR_ROUTE) ?? { kind: "wallet" })} />
    );
  return (
    <AppScreen route={LN_ADDR_ROUTE}>
      <AddressAmount lnAddress={target} />
    </AppScreen>
  );
}

function AddressAmount({ lnAddress }: { lnAddress: string }) {
  const { t } = useTranslation();
  const commands = H.useWalletCommands();
  const balance = H.useLoadedBalance();
  const {
    knownLnAddressPayContact: contact,
    knownLnAddressPayContactPictureUrl: pic,
  } = PayDrafts.useKnownLnAddressPayContact("lnAddressPay");
  const draft = PayDrafts.useLnAddressPayDraft();
  const amountSat = H.parsePositiveSat(draft.lnAddressPayAmount);
  const lnurl = H.useLnurlTargetPreview(
    lnAddress,
    amountSat,
    draft.setLnAddressPayAmount,
  );
  if (balance === null) return <LoadingState label={t("loading")} />;
  const display = Fmt.formatMiddleDots(
    contact?.lnAddress ??
      lnurl.preview?.lightningAddress ??
      LSH.inferLightningAddressFromLnurlTarget(lnAddress) ??
      Fmt.formatMiddleDots(LSH.getLnurlPayDisplayText(lnAddress), 36),
    36,
  );
  const invalid =
    !balance.canPayWithCashu ||
    amountSat <= 0 ||
    amountSat > balance.cashuBalanceAfterMelt ||
    lnurl.blocked;
  return (
    <PayPanel
      amount={draft.lnAddressPayAmount}
      feeHint
      maxSat={balance.cashuBalanceAfterMelt}
      busy={balance.cashuIsBusy || lnurl.loading}
      header={
        <TargetHead
          name={contact?.name || display}
          uri={pic}
          title={
            contact?.name ? (
              <Text variant="title" numberOfLines={1}>
                {contact.name}
              </Text>
            ) : null
          }
        >
          <Muted lines={1} testID="ln-address-pay-target">
            {display}
          </Muted>
          <AvailableBtn
            balance={balance.cashuBalance}
            onFill={() =>
              draft.setLnAddressPayAmount(String(balance.cashuBalance))
            }
          />
        </TargetHead>
      }
      note={
        lnurl.commentAllowed > 0
          ? {
              maxLength: lnurl.commentAllowed,
              onChange: draft.setLnAddressPayNote,
              value: draft.lnAddressPayNote,
            }
          : undefined
      }
      notices={
        <LnurlNotices
          error={lnurl.error}
          loading={lnurl.loading}
          preview={lnurl.preview}
        />
      }
      onAmountChange={draft.setLnAddressPayAmount}
      onSubmit={async () => {
        if (invalid || commands === null) return;
        await commands().payLightningAddressWithCashu(
          lnAddress,
          amountSat,
          lnurl.commentAllowed > 0
            ? draft.lnAddressPayNote.trim() || null
            : null,
          lnurl.preview,
        );
      }}
      submitDisabled={invalid || commands === null}
      blockedReason={lnurl.rangeError}
    />
  );
}

const LN_INV_ROUTE = { kind: "lnInvoicePay" } as const;
export function LnInvoicePayScreen() {
  const commands = H.useWalletCommands();
  const payment = H.useSingleFlight(
    async (p: { invoice: string; amountSat: number }) => {
      await commands?.().payLightningInvoiceWithCashu(p.invoice, p.amountSat);
    },
  );
  const invoice = H.useHeldWhile(
    useAtomValue(CPay.lnInvoicePayTargetAtom),
    payment.busy,
  );
  if (invoice === null)
    return (
      <Redirect href={routePath(upOf(LN_INV_ROUTE) ?? { kind: "wallet" })} />
    );
  return (
    <AppScreen route={LN_INV_ROUTE}>
      <InvoiceAmount
        key={invoice}
        invoice={invoice}
        canPay={commands !== null}
        paying={payment.busy}
        pay={payment.run}
      />
    </AppScreen>
  );
}

function InvoiceAmount(p: {
  invoice: string;
  canPay: boolean;
  paying: boolean;
  pay: (x: { invoice: string; amountSat: number }) => Promise<void>;
}) {
  const { t } = useTranslation();
  const balance = H.useLoadedBalance();
  const [amount, setAmount] = useState("");
  const desc = useMemo(
    () => LSH.getLightningInvoicePreview(p.invoice)?.description ?? null,
    [p.invoice],
  );
  if (balance === null) return <LoadingState label={t("loading")} />;
  const amountSat = H.parsePositiveSat(amount);
  const invalid =
    !balance.canPayWithCashu ||
    amountSat <= 0 ||
    amountSat > balance.cashuBalanceAfterMelt;
  return (
    <PayPanel
      amount={amount}
      feeHint
      maxSat={balance.cashuBalanceAfterMelt}
      busy={balance.cashuIsBusy || p.paying}
      header={
        <Stack gap="$xxs">
          {desc ? (
            <Text variant="title" numberOfLines={2}>
              {desc}
            </Text>
          ) : null}
          <Text color="$colorMuted">{Fmt.formatMiddleDots(p.invoice, 36)}</Text>
          <AvailableBtn
            alignSelf="flex-start"
            balance={balance.cashuBalance}
            onFill={() => setAmount(String(balance.cashuBalance))}
          />
        </Stack>
      }
      onAmountChange={setAmount}
      onSubmit={async () => {
        if (!invalid) await p.pay({ invoice: p.invoice, amountSat });
      }}
      submitDisabled={invalid || !p.canPay}
    />
  );
}

export function ManualPayScreen() {
  const { t } = useTranslation();
  const { push } = Nav.useNavigate();
  const contacts = useContacts();
  const pictureByNpub = useNostrPictureByNpub();
  const scan = useAtomValue(Scan.scanCommandsAtom);
  const onchainShown = OnchainHooks.useOnchainTransfersShown();
  const setOnchainPrefill = useAtomSet(onchainSendPrefillAtom);
  const [value, setValue] = useState("");
  const query = value.trim();
  const norm = ManualPay.normalizeSearch(query);
  const alias =
    ManualPay.shouldTryLinkyAlias(query) &&
    OnchainLib.onchainPayoutTarget(query) === null
      ? `${query}@linky.fit`
      : null;
  const suggestions = useMemo(
    () =>
      norm
        ? contacts
            .filter((c) =>
              ManualPay.contactSearchFields(c).some((f) =>
                ManualPay.normalizeSearch(f).includes(norm),
              ),
            )
            .slice(0, 5)
        : [],
    [contacts, norm],
  );
  const submit = H.useSingleFlight(async () => {
    if (!query || scan === null) return;
    Keyboard.dismiss();
    const exact = ManualPay.findExactContact(contacts, query);
    if (exact) push({ kind: "contactPay", id: exact.id });
    else await scan.read().handleScannedText(alias ?? query);
  });
  return (
    <AppScreen route={{ kind: "manualPay" }}>
      <Stack gap="$xl">
        <Stack gap="$md">
          <TextField
            testID="manual-pay-input"
            label={t("manualPayLabel")}
            autoFocus
            inputMode="text"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            placeholder={t("manualPayPlaceholder")}
            value={value}
            onChangeText={setValue}
            onSubmitEditing={() => void submit.run()}
            hint={
              alias
                ? t("manualPayLinkyAliasHint").replace("{address}", alias)
                : t("manualPayFormatsHint")
            }
          />
          <Button
            disabled={!query || submit.busy || scan === null}
            loading={submit.busy || scan === null}
            testID="manual-pay-continue"
            onPress={() => void submit.run()}
          >
            {t("manualPayContinue")}
          </Button>
        </Stack>
        {onchainShown ? (
          <ListRow
            icon="Bitcoin"
            title={t("onchainSendTitle")}
            testID="manual-pay-onchain-send"
            onPress={() => {
              setOnchainPrefill(null);
              push({ kind: "onchainSend" });
            }}
          />
        ) : null}
        {suggestions.length > 0 ? (
          <Section title={t("manualPaySuggestions")}>
            {suggestions.map((c) => {
              const sub = (c.lnAddress ?? "").trim() || (c.npub ?? "").trim();
              return (
                <ContactRow
                  key={c.id}
                  name={(c.name ?? "").trim() || t("contact")}
                  avatarUri={
                    contactPictureUrl(
                      normalizeNpubIdentifier(c.npub ?? ""),
                      pictureByNpub,
                    ) ?? undefined
                  }
                  preview={sub ? Fmt.formatMiddleDots(sub, 34) : undefined}
                  onPress={() => push({ kind: "contactPay", id: c.id })}
                />
              );
            })}
          </Section>
        ) : null}
      </Stack>
    </AppScreen>
  );
}

export function TopupScreen() {
  const showRef = UI.useTourTarget("topup-show-invoice");
  const { t } = useTranslation();
  const { push } = Nav.useNavigate();
  const currentNpub = useAtomValue(Sess.currentNpubAtom);
  const scan = useAtomValue(Scan.scanCommandsAtom);
  const onchainShown = OnchainHooks.useOnchainTransfersShown();
  const setInvoiceRequest = useAtomSet(H.topupInvoiceRequestAtom);
  const topup = useTopupInvoice();
  const amountSat = H.parsePositiveSat(topup.topupAmount);
  const invalid = !currentNpub || amountSat <= 0 || topup.topupInvoiceIsBusy;
  const input = KeypadHook.useAmountInputKeypad({
    amount: topup.topupAmount,
    onAmountChange: topup.setTopupAmount,
    displayAmounts: Disp.useDisplayAmounts(),
    readClipboardText,
  });
  return (
    <AppScreen
      route={{ kind: "topup" }}
      trailing={<ScanButton entryPoint="receive" />}
    >
      <FormBox>
        <AmountKeypad
          amount={topup.topupAmount}
          input={input}
          disabled={topup.topupInvoiceIsBusy}
          below={
            <PaymentNoteInput
              disabled={topup.topupInvoiceIsBusy}
              onChange={topup.setTopupNote}
              value={topup.topupNote}
            />
          }
        />
        <Button
          disabled={invalid}
          ref={showRef}
          data-guide="topup-show-invoice"
          testID="topup-show-invoice"
          onPress={() => {
            if (!invalid) {
              setInvoiceRequest(amountSat);
              push({ kind: "topupInvoice" });
            }
          }}
        >
          {t("topupShowInvoice")}
        </Button>
        <Row flexWrap="wrap" justifyContent="center" gap="$xs">
          <Ghost
            icon="CircleEllipsis"
            testID="topup-no-amount"
            label={t("topupNoAmount")}
            onPress={() => push({ kind: "topupNoAmount" })}
          />
          <Ghost
            icon="ClipboardPaste"
            disabled={scan === null}
            label={t("paste")}
            onPress={async () => {
              if (!(await input.pasteFromClipboard()))
                await scan?.read().pasteScanValue("receive");
            }}
          />
          {onchainShown ? (
            <Ghost
              icon="Bitcoin"
              testID="topup-onchain-receive"
              label={t("onchainReceiveTitle")}
              onPress={() => push({ kind: "onchainReceive" })}
            />
          ) : null}
        </Row>
      </FormBox>
    </AppScreen>
  );
}

export function TopupInvoiceScreen() {
  const { t } = useTranslation();
  const copyText = useCopyText();
  const { config } = useAtomValue(platformAtom);
  const receiveMethod = useAtomValue(Prefs.receiveMethodAtom);
  const defaultMintUrl = useAtomValue(defaultMintAtom);
  const topup = useTopupInvoice();
  const requestedSat = useAtomValue(H.topupInvoiceRequestAtom);
  if (requestedSat === null)
    return <Redirect href={routePath({ kind: "topup" })} />;
  const mint = (
    topup.topupMintUrl ??
    normalizeMintUrl(defaultMintUrl ?? config.mainMintUrl) ??
    config.mainMintUrl
  )
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  const universal =
    (topup.topupInvoiceQrPayload ?? topup.topupInvoice ?? "").trim() || null;
  const lightning = (topup.topupInvoice ?? "").trim() || null;
  const selected =
    (receiveMethod === "cashu"
      ? (topup.topupInvoiceCashuRequest ?? "").trim() || null
      : receiveMethod === "lightning"
        ? lightning
        : universal) ?? universal;
  const qrValue =
    selected !== null && selected === lightning
      ? optimizeCaseInsensitiveQrPayload(selected)
      : selected;
  const copyValue =
    selected === universal ? (lightning ?? universal) : selected;
  return (
    <AppScreen route={{ kind: "topupInvoice" }}>
      <Stack gap="$lg">
        <DisplayAmount
          amount={requestedSat}
          accessibilityLabel={t("topupInvoiceTitle")}
          caption={mint ? `${t("transactionDetailMint")}: ${mint}` : undefined}
        />
        {!topup.topupInvoiceIsBusy && qrValue ? (
          <QrCopy
            value={qrValue}
            tourTarget="topup-invoice-qr"
            qrTestID="topup-invoice-qr"
            secondary
            onCopy={() => {
              if (copyValue) void copyText(copyValue);
            }}
          />
        ) : !topup.topupInvoiceIsBusy && topup.topupInvoiceError ? (
          <Err title={topup.topupInvoiceError} />
        ) : (
          <LoadingState label={t("topupFetchingInvoice")} />
        )}
      </Stack>
    </AppScreen>
  );
}

export function TopupNoAmountScreen() {
  const { t } = useTranslation();
  const copyText = useCopyText();
  const target = (
    useEffectiveProfile().effectiveMyLightningAddress ?? ""
  ).trim();
  return (
    <AppScreen route={{ kind: "topupNoAmount" }}>
      {target ? (
        <QrCopy
          value={target}
          label={Fmt.formatShortLightningAddress(target)}
          onCopy={() => void copyText(target)}
        />
      ) : (
        <EmptyState title={t("topupNoAmountMissingAddress")} />
      )}
    </AppScreen>
  );
}

export function AutoPayLimitScreen() {
  const { t } = useTranslation();
  const tabsAtBottom = Nav.useTabsAtBottom();
  const [limit, setLimit] = useAtom(Prefs.lightningInvoiceAutoPayLimitAtom);
  const [amount, setAmount] = useState(() => (limit > 0 ? String(limit) : ""));
  const input = KeypadHook.useAmountInputKeypad({
    amount,
    onAmountChange: setAmount,
    displayAmounts: Disp.useDisplayAmounts(),
    readClipboardText,
  });
  const sat = H.parsePositiveSat(amount);
  return (
    <AppScreen route={{ kind: "advancedAutoPayLimit" }}>
      <Stack flexGrow={1} gap="$md">
        <AmountKeypad amount={amount} input={input} />
        <Button
          testID="auto-pay-limit-save"
          disabled={sat <= 0}
          onPress={() => {
            if (sat > 0) {
              setLimit(sat);
              Nav.openTab("settings", tabsAtBottom);
            }
          }}
        >
          {t("saveChanges")}
        </Button>
      </Stack>
    </AppScreen>
  );
}

export function ReceiveMethodScreen() {
  const { t } = useTranslation();
  const [receiveMethod, setReceiveMethod] = useAtom(Prefs.receiveMethodAtom);
  return (
    <AppScreen route={{ kind: "settingsReceiveMethod" }}>
      <Section grouped>
        {RecvMethod.RECEIVE_METHODS.map((m) => (
          <ListRow
            key={m}
            testID={`receive-method-${m}`}
            title={t(RecvMethod.RECEIVE_METHOD_LABEL_KEYS[m])}
            description={t(RecvMethod.RECEIVE_METHOD_HINT_KEYS[m])}
            selected={receiveMethod === m}
            onPress={() => setReceiveMethod(m)}
            chevron={false}
          />
        ))}
      </Section>
    </AppScreen>
  );
}

function TransactionAvatar(p: {
  history: TxHist.TransactionHistory;
  item: TransactionItem;
  size?: "md" | "lg";
}) {
  const c = p.item.contactId
    ? p.history.contactsById.get(p.item.contactId)
    : null;
  return (
    <Avatar
      name={c?.name || p.history.buildTitle(p.item)}
      uri={
        c
          ? (contactPictureUrl(c.npub, p.history.nostrPictureByNpub) ??
            undefined)
          : undefined
      }
      icon={c ? undefined : p.item.category === "lightning" ? "Zap" : "Bean"}
      size={p.size}
    />
  );
}

function HistoryRow(p: {
  amount: string;
  amountColor?: "$accentText" | "$colorStrong";
  faded: boolean;
  leading: ReactNode;
  meta?: ReactNode;
  notes: ReadonlyArray<{ text: string; lines: number; testID?: string }>;
  onPress: () => void;
  testID: string;
  timeText: string;
  title: string;
}) {
  return (
    <Stack testID={p.testID} opacity={p.faded ? UI.opacity.disabled : 1}>
      <ListRow
        leading={p.leading}
        title={p.title}
        chevron={false}
        onPress={p.onPress}
        description={
          <Stack gap="$xxs">
            {p.notes.map((n, i) => (
              <Text
                key={i}
                variant="caption"
                color="$colorSubtle"
                numberOfLines={n.lines}
                testID={n.testID}
              >
                {n.text}
              </Text>
            ))}
            <Row gap="$sm" flexWrap="wrap" alignItems="center">
              <Text variant="caption" color="$colorMuted">
                {p.timeText}
              </Text>
              {p.meta}
            </Row>
          </Stack>
        }
        trailing={
          <Text
            variant="label"
            bold
            color={p.amountColor ?? "$colorStrong"}
            fontVariant={["tabular-nums"]}
          >
            {p.amount}
          </Text>
        }
      />
    </Stack>
  );
}

const TransactionRow = memo(function TransactionRow({
  history,
  item,
  onSelect,
}: {
  history: TxHist.TransactionHistory;
  item: TransactionItem;
  onSelect: (id: string) => void;
}) {
  const onPress = useCallback(() => onSelect(item.id), [item.id, onSelect]);
  const title = history.buildTitle(item);
  const reqStatus = history.getRequestStatus(item);
  const problem = history.buildProblemStatusPill(item, reqStatus);
  const lnurlMsg = TxHist.readLnurlSuccessMessage(item);
  const recurringId =
    RP.readRecurringRunRef(item.details)?.recurringPaymentId ?? null;
  return (
    <HistoryRow
      testID="transaction-card"
      faded={
        reqStatus === "declined" ||
        item.status === "declined" ||
        item.status === "error" ||
        item.hiddenReason !== null ||
        item.isReturned
      }
      leading={<TransactionAvatar history={history} item={item} />}
      title={title}
      notes={[
        ...(item.note && item.note !== title
          ? [{ text: item.note, lines: 2 }]
          : []),
        ...(lnurlMsg ? [{ text: lnurlMsg, lines: 2 }] : []),
      ]}
      timeText={history.formatTimeText(item.createdAtSec)}
      meta={
        <>
          {recurringId ? (
            <Pill
              size="sm"
              tone="neutral"
              label={
                history.recurringIntervalById.get(recurringId) ??
                history.t("recurringPaymentTitle")
              }
              testID="transaction-recurring-pill"
            />
          ) : null}
          {problem ? (
            <Pill size="sm" label={problem.label} tone={problem.tone} />
          ) : null}
        </>
      }
      amount={TxHist.historyAmountText(history, item)}
      amountColor={item.direction === "in" ? "$accentText" : "$colorStrong"}
      onPress={onPress}
    />
  );
});

const Heading = ({ title }: { title: string }) => (
  <Row alignItems="center" minHeight="$controlSm">
    <Text variant="title" bold color="$colorStrong" role="heading" flex={1}>
      {title}
    </Text>
  </Row>
);

function RecurringPayments() {
  const { lang, t } = useTranslation();
  const { push } = Nav.useNavigate();
  const orders = RecOrders.useRecurringPaymentOrders();
  const contacts = useContactSummaries();
  const mintBalances = Inv.useWalletInventory().balances.perMint;
  const { displayCurrency, fiatRates, formatDisplayedAmountParts } =
    Disp.useDisplayAmounts();
  const addLabel = t("recurringPaymentNewTitle");
  return (
    <Stack gap="$sm">
      <Heading title={t("recurringPaymentsTitle")} />
      <Section grouped>
        {orders.map((o) => {
          const state = RP.recurringOrderState(o);
          const sat = RP.recurringAmountSat(o.amount, fiatRates);
          const bal =
            mintBalances.find((e) => e.mint === o.mintUrl)?.amount ?? 0;
          const due = `${Fmt.formatChatDayLabel(o.schedule.nextDueAtSec * 1000, lang, t)} ${Fmt.formatClockTime(o.schedule.nextDueAtSec, lang)}`;
          return (
            <HistoryRow
              key={o.id}
              testID="recurring-order-card"
              faded={state !== "active"}
              leading={
                <ContactSummaryAvatar contact={contacts.get(o.contactId)} />
              }
              title={RecOrders.recurringRecipientLabel(o, contacts)}
              notes={
                o.note
                  ? [{ text: o.note, lines: 1, testID: "recurring-order-note" }]
                  : []
              }
              timeText={
                state === "paused"
                  ? t("recurringStatusPaused")
                  : t("recurringNextAt").replace("{date}", due)
              }
              meta={
                <>
                  <Pill
                    size="sm"
                    tone="neutral"
                    label={describeRecurringInterval(o.schedule.interval, t)}
                  />
                  {state === "active" && sat !== null && bal < sat ? (
                    <Text
                      variant="caption"
                      color="$warningText"
                      testID="recurring-underfunded-hint"
                    >
                      {t("recurringInsufficientFundsHint")}
                    </Text>
                  ) : null}
                </>
              }
              amount={formatRecurringAmountText(o.amount, {
                displayCurrency,
                fiatRates,
                formatSat: formatDisplayedAmountParts,
                lang,
              })}
              onPress={() => push({ kind: "recurringPayment", id: o.id })}
            />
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

interface HistoryListItem {
  key: string;
  entry: HistoryEntry;
  dayAtMs: number | undefined;
  lastInDay: boolean;
}
const keyOfHistory = (i: HistoryListItem) => i.key;

export function WalletHistoryScreen() {
  const history = TxHist.useTransactionHistory();
  const { lang, t } = useTranslation();
  const { push } = Nav.useNavigate();
  const openTx = useCallback(
    (id: string) =>
      push({ kind: "transaction", id: TransactionId.orThrow(id) }),
    [push],
  );
  const listItems = useMemo<HistoryListItem[]>(() => {
    const days = history.entries.map((e) =>
      new Date(historyEntryTime(e) * 1000).toDateString(),
    );
    return history.entries.map((entry, i) => ({
      key:
        entry.kind === "onchainTransfer"
          ? `onchain:${entry.transfer.id}`
          : `tx:${entry.item.id}`,
      entry,
      dayAtMs:
        days[i - 1] === days[i] ? undefined : historyEntryTime(entry) * 1000,
      lastInDay: days[i + 1] !== days[i],
    }));
  }, [history.entries]);
  const renderItem = useCallback(
    (item: HistoryListItem): ReactElement => (
      <Stack paddingBottom={item.lastInDay ? "$sm" : "$none"}>
        <GroupedSectionRow
          title={
            item.dayAtMs === undefined
              ? undefined
              : Fmt.formatChatDayLabel(item.dayAtMs, lang, t)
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
              onSelect={openTx}
            />
          )}
        </GroupedSectionRow>
      </Stack>
    ),
    [history, lang, openTx, t],
  );
  const header = useMemo(
    () => (
      <Stack gap="$xxl" paddingBottom="$sm">
        <RecurringPayments />
        <Heading title={t("transactionsTitle")} />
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
        keyOf={keyOfHistory}
        renderItem={renderItem}
        header={header}
        empty={empty}
        gap="none"
      />
    </AppScreen>
  );
}

const txRecordId = (r: TransactionRecord) => r.id;
export function TransactionScreen() {
  const { t } = useTranslation();
  const route = Nav.useRoute("transaction");
  const records = useLiveValue<ReadonlyArray<TransactionRecord> | null>(
    useTransactionsRepository(),
    null,
  );
  const resolved = Nav.useRouteItem("transaction", "id", records, txRecordId);
  const history = TxHist.useTransactionHistory();
  if (route === null || resolved._tag === "NotFound")
    return (
      <Redirect
        href={routePath(
          upOf(route ?? { kind: "walletHistory" }) ?? { kind: "wallet" },
        )}
      />
    );
  const item =
    resolved._tag === "Found"
      ? (history.transactionsById.get(resolved.value.id) ?? null)
      : null;
  return (
    <AppScreen route={route}>
      {item === null ? (
        <LoadingState label={t("loading")} />
      ) : (
        <TransactionDetail history={history} item={item} />
      )}
    </AppScreen>
  );
}

function TransactionDetail({
  history,
  item,
}: {
  history: TxHist.TransactionHistory;
  item: TransactionItem;
}) {
  const { lang, t } = useTranslation();
  const copyText = useCopyText();
  const { push } = Nav.useNavigate();
  const setPrefill = useAtomSet(recurringPaymentPrefillAtom);
  const details = useMemo(
    () => history.buildDetailEntries(item),
    [history, item],
  );
  const problem = history.buildProblemStatusPill(
    item,
    history.getRequestStatus(item),
  );
  const recurringId =
    RP.readRecurringRunRef(item.details)?.recurringPaymentId ?? null;
  const repeatable = recurringId
    ? null
    : readRepeatablePayment(item, history.contactsById);
  return (
    <Stack gap="$xl" paddingTop="$sm">
      <Stack alignItems="center" gap="$sm">
        <TransactionAvatar history={history} item={item} size="lg" />
        <Text variant="title" textAlign="center">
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
            {TxHist.signedAmountText(history, item)}
          </Text>
        </UnitCyclePressable>
        {problem ? <Pill label={problem.label} tone={problem.tone} /> : null}
        {item.note ? (
          <Text color="$colorSubtle" textAlign="center">
            {item.note}
          </Text>
        ) : null}
      </Stack>
      <Section grouped>
        <ListRow
          title={t("transactionWhen")}
          value={Fmt.formatDateTime(item.createdAtSec * 1000, lang)}
        />
        {details.map((field, i) => (
          <ListRow
            key={`${field.label}:${i}`}
            title={field.label}
            trailing={
              <Stack gap="$xxs" alignItems="flex-end">
                {field.values.map((v, vi) =>
                  v.copyValue ? (
                    <Ghost
                      key={vi}
                      icon="Copy"
                      tooltip={t("copy")}
                      label={v.value}
                      onPress={() => void copyText(v.copyValue ?? "")}
                    />
                  ) : (
                    <Text key={vi} variant="label" color="$colorMuted">
                      {v.value.replace(/^https?:\/\//u, "")}
                    </Text>
                  ),
                )}
              </Stack>
            }
          />
        ))}
      </Section>
      {recurringId ? (
        <Button
          variant="secondary"
          icon="Repeat"
          onPress={() => push({ kind: "recurringPayment", id: recurringId })}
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
            setPrefill(repeatable);
            push({ kind: "recurringPaymentNew" });
          }}
        >
          {t("recurringRepeatAction")}
        </Button>
      ) : null}
    </Stack>
  );
}
