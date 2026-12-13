import type { Translate } from "@linky-fit/linky-core/i18n/index";
import * as LSH from "@linky-fit/linkshu";
import * as Lsync from "@linky-fit/linksync";
import { useLiveValue } from "@linky-fit/linksync/react";
import * as Links from "@linky-fit/linkstr-react";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/contacts";
import * as LW from "@linky-fit/linky-core/lib/wallet";
import * as RC from "@linky-fit/linky-core/react/contacts";
import * as RM from "@linky-fit/linky-core/react/misc";
import { useSendChatMessage } from "@linky-fit/linky-core/react/messages";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile";
import * as RW from "@linky-fit/linky-core/react/wallet";
import * as CS from "@linky-fit/linky-core/state/contacts";
import * as Msg from "@linky-fit/linky-core/state/messages";
import * as Sess from "@linky-fit/linky-core/state/session";
import * as Sh from "@linky-fit/linky-core/state/shell";
import * as SW from "@linky-fit/linky-core/state/wallet";
import * as U from "@linky-fit/linky-core/utils";
import * as RP from "@linky-fit/recurring-payment";
import * as UI from "@linky-fit/ui";
import { memo, useCallback as cb, useMemo, useRef, useState } from "react";
import type { Dispatch, ReactElement, ReactNode, SetStateAction } from "react";
import { Keyboard } from "react-native";
import { readClipboardText, useCopyText } from "../contacts/helpers";
import { AppScreen } from "../navigation/AppScreen";
import * as Nav from "../navigation/navigate";
import { ScanButton } from "../scan/ScanSheet";
import * as H from "./hooks";
import { OnchainTransferRow } from "./onchain/OnchainParts";
import { ContactSummaryAvatar } from "./recurring/RecurringPaymentScreens";
const useV = Links.useAtomValue;
const noop = () => {};
const nil = () => null;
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
const FORM_P = {
  gap: "$md",
  flexGrow: 1,
  width: "100%",
  maxWidth: "$form",
  alignSelf: "center",
  $wide: { justifyContent: "center" },
} as const;
const R_WALLET = { kind: "wallet" } as const;
const TargetHead = (p: {
  name: string;
  uri: string | null;
  title?: ReactNode;
  titleText?: string | null | undefined;
  children?: ReactNode;
}) =>
  H.ctr(
    "$xs",
    <UI.Avatar name={p.name} uri={p.uri ?? undefined} size="md" />,
    p.title ??
      (p.titleText
        ? H.txt(p.titleText, { variant: "title", numberOfLines: 1 })
        : null),
    p.children,
  );
const QrCopy = (p: {
  value: string;
  onCopy: () => void;
  label?: string;
  secondary?: boolean;
  qrTestID?: string;
  tourTarget?: string;
}) => {
  const { t } = RM.useTranslation();
  const ref = UI.useTourTarget(p.tourTarget);
  const qr = (
    <UI.QRCode
      testID={p.qrTestID}
      value={p.value}
      accessibilityLabel={t("copy")}
      onPress={p.onCopy}
    />
  );
  return H.col(
    "$lg",
    p.tourTarget ? <UI.Stack ref={ref}>{qr}</UI.Stack> : qr,
    p.label &&
      H.txt(p.label, {
        variant: "label",
        color: "$colorSubtle",
        textAlign: "center",
      }),
    H.btn(t("copy"), p.onCopy, {
      variant: p.secondary ? "secondary" : undefined,
      icon: "Copy",
      testID: "topup-invoice-copy",
    }),
  );
};
export function UnitCyclePressable(p: {
  children: ReactNode;
  cycles?: boolean | undefined;
  accessibilityLabel?: string | undefined;
  testID?: string | undefined;
}) {
  const { t } = RM.useTranslation();
  const { allowedDisplayCurrencies, cycleDisplayCurrency } =
    RM.useDisplayCurrencyCycle();
  const frame = {
    alignSelf: "center",
    maxWidth: "100%",
    "aria-label": p.accessibilityLabel,
    testID: p.testID,
  } as const;
  return !(p.cycles ?? true) || allowedDisplayCurrencies.length <= 1 ? (
    <UI.Stack {...frame}>{p.children}</UI.Stack>
  ) : (
    <UI.Pressable
      {...frame}
      tooltip={t("unitCycleAction")}
      onPress={cycleDisplayCurrency}
    >
      {p.children}
    </UI.Pressable>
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
  const { lang } = RM.useTranslation();
  const { formatDisplayedAmountParts } = RM.useDisplayAmounts();
  const typed = p.typedValue ?? null;
  let amt: { value: string; unit?: string };
  if (typeof p.amount === "string") amt = { value: p.amount };
  else {
    const parts = formatDisplayedAmountParts(p.amount);
    amt = {
      value:
        typed === null
          ? `${parts.approxPrefix}${parts.amountText}`
          : `${Number(typed) > 0 ? parts.approxPrefix : ""}${lang === "en" ? typed : typed.replace(".", ",")}`,
      unit: parts.unitLabel,
    };
  }
  return (
    <UnitCyclePressable
      cycles={p.cycles ?? typeof p.amount === "number"}
      accessibilityLabel={p.accessibilityLabel}
      testID={p.testID}
    >
      <UI.Amount {...amt} caption={p.caption} size={p.size ?? "md"} />
    </UnitCyclePressable>
  );
}
export function PaymentNoteInput(p: {
  disabled?: boolean;
  maxLength?: number;
  onChange: (v: string) => void;
  value: string;
}) {
  const { t } = RM.useTranslation();
  return H.field(t("paymentNoteLabel"), p.value, p.onChange, {
    testID: "payment-note",
    hideLabel: true,
    placeholder: t("paymentNotePlaceholder"),
    maxLength: Math.min(p.maxLength ?? 140, 140),
    textAlign: "center",
    borderRadius: "$pill",
    autoComplete: "off",
    autoCapitalize: "sentences",
    enterKeyHint: "done",
    disabled: p.disabled,
  });
}
export function AmountKeypad(p: {
  amount: string;
  input: RW.AmountInput;
  disabled?: boolean;
  below?: ReactNode;
}) {
  const { t } = RM.useTranslation();
  const { displayUnit } = RM.useDisplayAmounts();
  return (
    <>
      {H.col(
        {
          flexGrow: 1,
          justifyContent: "center",
          gap: "$md",
          $wide: { flexGrow: 0 },
        },
        H.col(
          { testID: "amount-display", paddingVertical: "$xl" },
          <DisplayAmount
            amount={H.parsePositiveSat(p.amount)}
            typedValue={p.input.inputDisplayValue}
            size="lg"
          />,
        ),
        p.below,
      )}
      <UI.Keypad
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
const AvailBtn = (p: { bal: number; onFill: () => void; left?: boolean }) => {
  const { t } = RM.useTranslation();
  return H.gbtn(
    `${t("availablePrefix")} ${RM.useDisplayAmounts().formatDisplayedAmountText(p.bal)}`,
    p.onFill,
    {
      disabled: p.bal <= 0,
      alignSelf: p.left ? "flex-start" : undefined,
    },
  );
};
function FeeHint({ sat }: { sat: number }) {
  const { lang, t } = RM.useTranslation();
  const mint = LSH.planSendMint({
    balances: RW.useWalletInventory().balances.perMint,
    amount: sat,
    isPreferredMint: LW.isSpellingOf(useV(SW.defaultMintAtom)),
  });
  const fee = RW.useLightningFeeProbe(
    H.useLinkshuCommands()?.probeLightningFee ?? null,
    mint,
  );
  if (typeof fee === "string") return null;
  const s = U.formatDisplayAmountText(Math.ceil((sat * fee.percent) / 100), {
    displayCurrency: "sat",
    fiatRates: null,
    lang,
  });
  return H.cap(H.sub(t("payLightningFeeHint"), s), {
    center: true,
    testID: "lightning-fee-hint",
  });
}
const lnurlNotice = (
  ln:
    | {
        error: string | null;
        loading: boolean;
        preview: LSH.LnurlPayPreview | null;
      }
    | undefined,
  t: Translate,
) =>
  !ln
    ? null
    : ln.loading
      ? H.loading(t("lnurlPayLoading"))
      : ln.error
        ? H.notice(t("lnurlPayLoadFailed"), "danger", { description: ln.error })
        : ln.preview?.description &&
            ln.preview.minSendableSat === ln.preview.maxSendableSat
          ? H.muted(ln.preview.description, {
              textAlign: "center",
              numberOfLines: 2,
            })
          : null;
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
  lnurl?: ReturnType<typeof H.useLnurlTargetPreview> | undefined;
  onAmountChange: Dispatch<SetStateAction<string>>;
  onSubmit: () => Promise<void>;
  submitDisabled: boolean;
  submitIcon?: UI.IconName;
  submitLabel?: string;
  tourTarget?: string;
}) {
  const { t } = RM.useTranslation();
  const input = RW.useAmountInputKeypad({
    amount: p.amount,
    onAmountChange: p.onAmountChange,
    displayAmounts: RM.useDisplayAmounts(),
    readClipboardText,
  });
  const send = H.useSingleFlight(p.onSubmit);
  const ref = UI.useTourTarget(p.tourTarget);
  const sat = H.parsePositiveSat(p.amount);
  const blocked =
    p.lnurl?.rangeError ??
    (p.maxSat !== undefined && sat > p.maxSat
      ? t("payInsufficient")
      : undefined);
  const busy = p.busy || send.busy;
  return H.col(
    FORM_P,
    p.header,
    p.notices,
    lnurlNotice(p.lnurl, t),
    <UI.Stack ref={ref} gap="$md" flexGrow={1} $wide={{ flexGrow: 0 }}>
      <AmountKeypad
        amount={p.amount}
        input={input}
        disabled={busy}
        below={
          <>
            {H.col(
              { minHeight: 32, justifyContent: "center", alignItems: "center" },
              blocked ? (
                H.txt(blocked, {
                  variant: "caption",
                  bold: true,
                  color: "$danger",
                  textAlign: "center",
                  numberOfLines: 2,
                  testID: "payment-blocked-reason",
                })
              ) : p.feeHint && sat > 0 ? (
                <FeeHint sat={sat} />
              ) : null,
            )}
            {p.note && <PaymentNoteInput {...p.note} />}
          </>
        }
      />
      {H.btn(p.submitLabel ?? t("paySend"), send.run, {
        icon: p.submitIcon ?? "HandCoins",
        loading: busy,
        disabled: busy || p.submitDisabled,
        tooltip: blocked,
        testID: "pay-send",
      })}
    </UI.Stack>,
  );
}
export function WalletHome() {
  const topupRef = UI.useTourTarget("wallet-topup");
  const sendRef = UI.useTourTarget("wallet-send");
  const { t } = RM.useTranslation();
  const fmt = RM.useDisplayAmounts().formatDisplayedAmountText;
  const { push } = Nav.useNavigate();
  const scan = useV(Sh.scanCommandsAtom);
  const scanOpen = useV(Sh.scanIsOpenAtom);
  const { deferredReceives, loaded } = RW.useWalletInventory();
  const { cashuTotalBalance } = RW.useWalletBalance(
    useV(Sess.platformAtom).config.mainMintUrl,
  );
  const pendingOnchain = LW.unfinishedOnchainTransfers(
    RW.useOnchainTransfers(),
  );
  const pendTotal = deferredReceives.reduce((s, { amount }) => s + amount, 0);
  const mints = [
    ...new Set(deferredReceives.map(({ mint }) => U.normalizeMintUrl(mint))),
  ];
  const btns: ReadonlyArray<
    readonly [UI.IconName, string, typeof topupRef, string, () => void, boolean]
  > = [
    [
      "ArrowDownRight",
      "wallet-receive",
      topupRef,
      t("walletReceive"),
      () => push({ kind: "topup" }),
      false,
    ],
    [
      "ArrowUpRight",
      "wallet-send",
      sendRef,
      t("walletSend"),
      () => void scan?.read().openWalletScan(),
      !scan || scanOpen,
    ],
  ];
  return H.col(
    { flexGrow: 1, gap: "$xxl", justifyContent: "space-between" },
    H.col(
      "$xxl",
      H.col(
        { alignItems: "center", gap: "$xs", paddingTop: "$xxl" },
        loaded ? (
          <DisplayAmount
            amount={cashuTotalBalance}
            accessibilityLabel={t("cashuBalance")}
            size="xl"
            testID="wallet-balance"
          />
        ) : (
          H.loading(t("cashuBalance"))
        ),
        deferredReceives.length > 0 &&
          H.pill(H.sub(t("mintPendingAmount"), fmt(pendTotal)), "warning", {
            size: undefined,
            testID: "wallet-pending",
            leading: <UI.Icon name="Clock" size="sm" color="$warningText" />,
            onPress: () =>
              push(
                mints.length === 1 && mints[0] !== undefined
                  ? { kind: "mint", id: mints[0] }
                  : { kind: "mints" },
              ),
          }),
        H.gbtn(t("walletHistory"), () => push({ kind: "walletHistory" }), {
          icon: "History",
          testID: "wallet-history-button",
        }),
      ),
      pendingOnchain.length > 0 &&
        H.sec(
          { grouped: true, title: t("onchainTransfersInProgress") },
          ...pendingOnchain.map((tr) => (
            <OnchainTransferRow key={tr.id} transfer={tr} />
          )),
        ),
    ),
    H.row(
      "$sm",
      ...btns.map(([icon, id, ref, label, onPress, disabled]) => (
        <UI.Button
          key={id}
          flex={1}
          icon={icon}
          minHeight="$controlLg"
          borderRadius="$pill"
          testID={id}
          ref={ref}
          onPress={onPress}
          disabled={disabled}
        >
          {label}
        </UI.Button>
      )),
    ),
  );
}
const useContactsList = () => useV(CS.contactsAtom);
type Contact = ReturnType<typeof useContactsList>[number];
const contactIdOf = (c: Contact) => c.id;
const CONTACT_PAY_ROUTE = { kind: "contactPay" } as const;
export function ContactPayScreen() {
  const { t } = RM.useTranslation();
  const route = Nav.useRoute("contactPay");
  const contacts = useContactsList();
  const loaded = useV(CS.contactsLoadedAtom);
  const contact = Nav.useRouteItem(
    "contactPay",
    "id",
    loaded ? contacts : null,
    contactIdOf,
  );
  const bal = H.useLoadedBalance();
  return H.itemScreen(
    route,
    { kind: "contacts" },
    contact._tag === "NotFound",
    contact._tag === "Found" && bal ? (
      <PayContact
        key={contact.value.id}
        contact={contact.value}
        bal={bal.cashuBalance}
        max={bal.cashuBalanceAfterMelt}
      />
    ) : null,
    t("loading"),
  );
}
function PayContact({
  contact,
  bal,
  max,
}: {
  contact: Contact;
  bal: number;
  max: number;
}) {
  const { t } = RM.useTranslation();
  const { push } = Nav.useNavigate();
  const setStatus = RM.useSetStatus();
  const offerMove = H.useMintMoveOffer();
  const busy = useV(SW.walletOpRunningAtom);
  const cashuOn = useV(SW.payWithCashuEnabledAtom);
  const intent = useV(SW.contactPaymentIntentAtom);
  const [method, setMethod] = Links.useAtom(SW.contactPayMethodAtom);
  const [amt, setAmt] = Links.useAtom(SW.payAmountAtom);
  const setLnTarget = Links.useAtomSet(SW.lnAddressPayTargetAtom);
  const { setLnAddressPay } = RW.useLnAddressPayDraft();
  const [note, setNote] = useState("");
  const ln = (contact.lnAddress ?? "").trim();
  const npub = U.normalizeNpubIdentifier(contact.npub ?? "");
  const pic = contactPictureUrl(npub, RC.useNostrPictureByNpub());
  RW.useContactPayMethod({
    payWithCashuEnabled: cashuOn,
    routeKind: "contactPay",
    selectedContactLnAddress: ln,
    selectedContactNpub: npub ?? "",
    setContactPayMethod: setMethod,
  });
  const { paySelectedContact } = RW.useContactPayments({
    ...RM.usePaidOverlayCommands(),
    cashuBalance: bal,
    contactPayMethod: method,
    contacts: useContactsList(),
    formatDisplayedAmountParts:
      RM.useDisplayAmounts().formatDisplayedAmountParts,
    getBankPaymentOfferForSettlement: nil,
    isBankPaymentOfferCanceled: () => false,
    openChat: (id: Lsync.ContactId) => push({ kind: "chat", id }),
    openLnAddressPay: (a) => (setLnTarget(a), push({ kind: "lnAddressPay" })),
    payAmount: amt,
    pushToast: RM.usePushToast(),
    rememberFirstPayment: RW.useRememberFirstPayment(),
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
    walletOpRunning: busy,
  });
  const canCashu = cashuOn && Boolean(npub);
  const showTog = canCashu && Boolean(ln);
  const pm =
    method === "lightning" || method === "cashu"
      ? method
      : canCashu
        ? "cashu"
        : "lightning";
  const lnOn = pm === "lightning" && ln !== "";
  const sat = H.parsePositiveSat(amt);
  const lnurl = H.useLnurlTargetPreview(lnOn ? ln : "", sat, setAmt);
  if (intent === "request")
    return <RequestContact contact={contact} pic={pic} />;
  const noteIn =
    !lnOn || lnurl.commentAllowed > 0
      ? {
          maxLength: lnOn ? lnurl.commentAllowed : Number.MAX_SAFE_INTEGER,
          onChange: setNote,
          value: note,
        }
      : undefined;
  const bad =
    (pm === "lightning" ? !ln : !canCashu) ||
    sat <= 0 ||
    sat > max ||
    lnurl.blocked;
  const mLbl = pm === "lightning" ? "Lightning" : "Cashu";
  const title =
    contact.name || showTog
      ? H.row(
          "$xs",
          contact.name &&
            H.txt(contact.name, {
              variant: "title",
              numberOfLines: 1,
              flexShrink: 1,
            }),
          H.ibtn(
            pm === "lightning" ? "Zap" : "Bean",
            mLbl,
            () => setMethod(pm === "lightning" ? "cashu" : "lightning"),
            {
              testID: "contact-pay-method",
              size: "sm",
              variant: showTog ? "secondary" : "ghost",
              disabled: !showTog,
              tooltip: showTog ? mLbl : undefined,
            },
          ),
        )
      : null;
  const notices = (
    <>
      {pm === "cashu" && !cashuOn && H.notice(t("payWithCashuDisabled"))}
      {pm === "cashu" && !npub && H.notice(t("chatMissingContactNpub"))}
      {pm === "lightning" && !ln && H.notice(t("payMissingLn"))}
    </>
  );
  return (
    <PayPanel
      tourTarget="pay-step3"
      amount={amt}
      feeHint={lnOn}
      maxSat={max}
      busy={busy}
      header={
        <TargetHead name={contact.name ?? ""} uri={pic} title={title}>
          <AvailBtn bal={bal} onFill={() => setAmt(String(bal))} />
        </TargetHead>
      }
      note={noteIn}
      notices={notices}
      lnurl={lnOn ? lnurl : undefined}
      onAmountChange={setAmt}
      onSubmit={() =>
        paySelectedContact({ note: noteIn ? note.trim() || null : null })
      }
      submitDisabled={bad}
    />
  );
}
function RequestContact({
  contact,
  pic,
}: {
  contact: Contact;
  pic: string | null;
}) {
  const { t } = RM.useTranslation();
  const { replace } = Nav.useNavigate();
  const setStatus = RM.useSetStatus();
  const [amt, setAmt] = Links.useAtom(SW.payAmountAtom);
  const [note, setNote] = useState("");
  const [busy, setBusy] = Links.useAtom(Msg.chatSendBusyAtom);
  const sendChatMessage = useSendChatMessage({
    ...NO_CHAT_UI,
    ...Links.useAtomSuspense(Msg.chatWritesAtom).value,
    chatSendIsBusy: busy,
    currentNsec: useV(Sess.currentNsecAtom),
    route: CONTACT_PAY_ROUTE,
    selectedContact: contact,
    setChatSendIsBusy: setBusy,
    setStatus,
    t,
  });
  const req = useRef(false);
  const requestContact = RW.useContactPaymentRequest({
    currentNpub: useV(Sess.currentNpubAtom),
    leaveTo: (kind, id) => ((req.current = true), replace({ kind, id })),
    logPaymentEvent: RW.usePaymentLog().logPaymentEvent,
    mainMintUrl: useV(Sess.platformAtom).config.mainMintUrl,
    payAmount: amt,
    contactId: contact.id,
    selectedContact: contact,
    sendChatMessage,
    setStatus,
    t,
  });
  const npub = U.normalizeNpubIdentifier(contact.npub ?? "");
  return (
    <PayPanel
      tourTarget="pay-step3"
      amount={amt}
      busy={busy}
      header={
        <TargetHead
          name={contact.name ?? ""}
          uri={pic}
          titleText={contact.name}
        >
          {H.muted(t("requestPaymentHint"), { textAlign: "center" })}
        </TargetHead>
      }
      note={{
        maxLength: Number.MAX_SAFE_INTEGER,
        onChange: setNote,
        value: note,
      }}
      notices={npub ? null : H.notice(t("chatMissingContactNpub"))}
      onAmountChange={setAmt}
      onSubmit={async () =>
        void (
          !req.current && (await requestContact({ note: note.trim() || null }))
        )
      }
      submitDisabled={!npub || H.parsePositiveSat(amt) <= 0}
      submitIcon="Request"
      submitLabel={t("requestPaymentSend")}
    />
  );
}
const LN_ADDR_ROUTE = { kind: "lnAddressPay" } as const;
export function LnAddressPayScreen() {
  const target = useV(SW.lnAddressPayTargetAtom);
  return target === null ? (
    H.redirectUp(LN_ADDR_ROUTE, R_WALLET)
  ) : (
    <AppScreen route={LN_ADDR_ROUTE}>
      <AddressAmount lnAddress={target} />
    </AppScreen>
  );
}
function AddressAmount({ lnAddress }: { lnAddress: string }) {
  const { t } = RM.useTranslation();
  const cmds = H.useWalletCommands();
  const bal = H.useLoadedBalance();
  const {
    knownLnAddressPayContact: c,
    knownLnAddressPayContactPictureUrl: pic,
  } = RW.useKnownLnAddressPayContact("lnAddressPay");
  const d = RW.useLnAddressPayDraft();
  const sat = H.parsePositiveSat(d.lnAddressPayAmount);
  const lnurl = H.useLnurlTargetPreview(
    lnAddress,
    sat,
    d.setLnAddressPayAmount,
  );
  if (!bal) return H.loading(t("loading"));
  const disp = U.formatMiddleDots(
    c?.lnAddress ??
      lnurl.preview?.lightningAddress ??
      LSH.inferLightningAddressFromLnurlTarget(lnAddress) ??
      U.formatMiddleDots(LSH.getLnurlPayDisplayText(lnAddress), 36),
    36,
  );
  const bad =
    !bal.canPayWithCashu ||
    sat <= 0 ||
    sat > bal.cashuBalanceAfterMelt ||
    lnurl.blocked;
  return (
    <PayPanel
      amount={d.lnAddressPayAmount}
      feeHint
      maxSat={bal.cashuBalanceAfterMelt}
      busy={bal.cashuIsBusy || lnurl.loading}
      header={
        <TargetHead name={c?.name || disp} uri={pic} titleText={c?.name}>
          {H.muted(disp, {
            textAlign: "center",
            numberOfLines: 1,
            testID: "ln-address-pay-target",
          })}
          <AvailBtn
            bal={bal.cashuBalance}
            onFill={() => d.setLnAddressPayAmount(String(bal.cashuBalance))}
          />
        </TargetHead>
      }
      note={
        lnurl.commentAllowed > 0
          ? {
              maxLength: lnurl.commentAllowed,
              onChange: d.setLnAddressPayNote,
              value: d.lnAddressPayNote,
            }
          : undefined
      }
      lnurl={lnurl}
      onAmountChange={d.setLnAddressPayAmount}
      onSubmit={async () =>
        void (
          !bad &&
          cmds &&
          (await cmds().payLightningAddressWithCashu(
            lnAddress,
            sat,
            lnurl.commentAllowed > 0 ? d.lnAddressPayNote.trim() || null : null,
            lnurl.preview,
          ))
        )
      }
      submitDisabled={bad || !cmds}
    />
  );
}
const LN_INV_ROUTE = { kind: "lnInvoicePay" } as const;
export function LnInvoicePayScreen() {
  const cmds = H.useWalletCommands();
  const pay = H.useSingleFlight(
    async (p: { invoice: string; amountSat: number }) => {
      await cmds?.().payLightningInvoiceWithCashu(p.invoice, p.amountSat);
    },
  );
  const invoice = H.useHeldWhile(useV(SW.lnInvoicePayTargetAtom), pay.busy);
  return invoice === null ? (
    H.redirectUp(LN_INV_ROUTE, R_WALLET)
  ) : (
    <AppScreen route={LN_INV_ROUTE}>
      <InvoiceAmount
        key={invoice}
        invoice={invoice}
        canPay={cmds !== null}
        paying={pay.busy}
        pay={pay.run}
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
  const { t } = RM.useTranslation();
  const bal = H.useLoadedBalance();
  const [amt, setAmt] = useState("");
  const desc = useMemo(
    () => LSH.getLightningInvoicePreview(p.invoice)?.description ?? null,
    [p.invoice],
  );
  if (!bal) return H.loading(t("loading"));
  const sat = H.parsePositiveSat(amt);
  const bad =
    !bal.canPayWithCashu || sat <= 0 || sat > bal.cashuBalanceAfterMelt;
  return (
    <PayPanel
      amount={amt}
      feeHint
      maxSat={bal.cashuBalanceAfterMelt}
      busy={bal.cashuIsBusy || p.paying}
      header={H.col(
        "$xxs",
        desc && H.txt(desc, { variant: "title", numberOfLines: 2 }),
        H.muted(U.formatMiddleDots(p.invoice, 36)),
        <AvailBtn
          left
          bal={bal.cashuBalance}
          onFill={() => setAmt(String(bal.cashuBalance))}
        />,
      )}
      onAmountChange={setAmt}
      onSubmit={async () =>
        void (!bad && (await p.pay({ invoice: p.invoice, amountSat: sat })))
      }
      submitDisabled={bad || !p.canPay}
    />
  );
}
export function ManualPayScreen() {
  const { t } = RM.useTranslation();
  const { push } = Nav.useNavigate();
  const contacts = RC.useContacts();
  const pics = RC.useNostrPictureByNpub();
  const scan = useV(Sh.scanCommandsAtom);
  const onchain = RW.useOnchainTransfersShown();
  const setOnchain = Links.useAtomSet(SW.onchainSendPrefillAtom);
  const [val, setVal] = useState("");
  const q = val.trim();
  const norm = LW.normalizeSearch(q);
  const alias =
    LW.shouldTryLinkyAlias(q) && LW.onchainPayoutTarget(q) === null
      ? `${q}@linky.fit`
      : null;
  const sugs = useMemo(
    () =>
      norm
        ? contacts
            .filter((c) =>
              LW.contactSearchFields(c).some((f) =>
                LW.normalizeSearch(f).includes(norm),
              ),
            )
            .slice(0, 5)
        : [],
    [contacts, norm],
  );
  const submit = H.useSingleFlight(async () => {
    if (!q || !scan) return;
    Keyboard.dismiss();
    const exact = LW.findExactContact(contacts, q);
    if (exact) push({ kind: "contactPay", id: exact.id });
    else await scan.read().handleScannedText(alias ?? q);
  });
  return (
    <AppScreen route={{ kind: "manualPay" }}>
      {H.col(
        "$xl",
        H.col(
          "$md",
          H.field(t("manualPayLabel"), val, setVal, {
            testID: "manual-pay-input",
            autoFocus: true,
            inputMode: "text",
            autoCapitalize: "none",
            autoComplete: "off",
            spellCheck: false,
            placeholder: t("manualPayPlaceholder"),
            onSubmitEditing: () => void submit.run(),
            hint: alias
              ? H.sub(t("manualPayLinkyAliasHint"), alias)
              : t("manualPayFormatsHint"),
          }),
          H.btn(t("manualPayContinue"), submit.run, {
            disabled: !q || submit.busy || !scan,
            loading: submit.busy || !scan,
            testID: "manual-pay-continue",
          }),
        ),
        onchain &&
          H.lr(t("onchainSendTitle"), {
            icon: "Bitcoin",
            testID: "manual-pay-onchain-send",
            onPress: () => (setOnchain(null), push({ kind: "onchainSend" })),
          }),
        sugs.length > 0 &&
          H.sec(
            t("manualPaySuggestions"),
            ...sugs.map((c) => {
              const s = (c.lnAddress ?? "").trim() || (c.npub ?? "").trim();
              return (
                <UI.ContactRow
                  key={c.id}
                  name={(c.name ?? "").trim() || t("contact")}
                  avatarUri={
                    contactPictureUrl(
                      U.normalizeNpubIdentifier(c.npub ?? ""),
                      pics,
                    ) ?? undefined
                  }
                  preview={s ? U.formatMiddleDots(s, 34) : undefined}
                  onPress={() => push({ kind: "contactPay", id: c.id })}
                />
              );
            }),
          ),
      )}
    </AppScreen>
  );
}
export function TopupScreen() {
  const showRef = UI.useTourTarget("topup-show-invoice");
  const { t } = RM.useTranslation();
  const { push } = Nav.useNavigate();
  const npub = useV(Sess.currentNpubAtom);
  const scan = useV(Sh.scanCommandsAtom);
  const onchain = RW.useOnchainTransfersShown();
  const setReq = Links.useAtomSet(H.topupInvoiceRequestAtom);
  const top = RW.useTopupInvoice();
  const sat = H.parsePositiveSat(top.topupAmount);
  const bad = !npub || sat <= 0 || top.topupInvoiceIsBusy;
  const input = RW.useAmountInputKeypad({
    amount: top.topupAmount,
    onAmountChange: top.setTopupAmount,
    displayAmounts: RM.useDisplayAmounts(),
    readClipboardText,
  });
  return (
    <AppScreen
      route={{ kind: "topup" }}
      trailing={<ScanButton entryPoint="receive" />}
    >
      {H.col(
        FORM_P,
        <AmountKeypad
          amount={top.topupAmount}
          input={input}
          disabled={top.topupInvoiceIsBusy}
          below={
            <PaymentNoteInput
              disabled={top.topupInvoiceIsBusy}
              onChange={top.setTopupNote}
              value={top.topupNote}
            />
          }
        />,
        <UI.Button
          disabled={bad}
          ref={showRef}
          data-guide="topup-show-invoice"
          testID="topup-show-invoice"
          onPress={() => !bad && (setReq(sat), push({ kind: "topupInvoice" }))}
        >
          {t("topupShowInvoice")}
        </UI.Button>,
        H.row(
          { flexWrap: "wrap", justifyContent: "center", gap: "$xs" },
          H.gbtn(t("topupNoAmount"), () => push({ kind: "topupNoAmount" }), {
            icon: "CircleEllipsis",
            testID: "topup-no-amount",
          }),
          H.gbtn(
            t("paste"),
            async () =>
              !(await input.pasteFromClipboard())
                ? scan?.read().pasteScanValue("receive")
                : undefined,
            {
              icon: "ClipboardPaste",
              disabled: !scan,
            },
          ),
          onchain &&
            H.gbtn(
              t("onchainReceiveTitle"),
              () => push({ kind: "onchainReceive" }),
              { icon: "Bitcoin", testID: "topup-onchain-receive" },
            ),
        ),
      )}
    </AppScreen>
  );
}
export function TopupInvoiceScreen() {
  const { t } = RM.useTranslation();
  const copyText = useCopyText();
  const { config } = useV(Sess.platformAtom);
  const method = useV(SW.receiveMethodAtom);
  const defMint = useV(SW.defaultMintAtom);
  const top = RW.useTopupInvoice();
  const reqSat = useV(H.topupInvoiceRequestAtom);
  if (reqSat === null) return H.redirectUp(null, { kind: "topup" });
  const mint = (
    top.topupMintUrl ??
    U.normalizeMintUrl(defMint ?? config.mainMintUrl) ??
    config.mainMintUrl
  )
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  const univ =
    (top.topupInvoiceQrPayload ?? top.topupInvoice ?? "").trim() || null;
  const ln = (top.topupInvoice ?? "").trim() || null;
  const sel =
    (method === "cashu"
      ? (top.topupInvoiceCashuRequest ?? "").trim() || null
      : method === "lightning"
        ? ln
        : univ) ?? univ;
  const qr = sel && sel === ln ? U.optimizeCaseInsensitiveQrPayload(sel) : sel;
  const copyVal = sel === univ ? (ln ?? univ) : sel;
  return (
    <AppScreen route={{ kind: "topupInvoice" }}>
      {H.col(
        "$lg",
        <DisplayAmount
          amount={reqSat}
          accessibilityLabel={t("topupInvoiceTitle")}
          caption={mint ? `${t("transactionDetailMint")}: ${mint}` : undefined}
        />,
        !top.topupInvoiceIsBusy && qr ? (
          <QrCopy
            value={qr}
            tourTarget="topup-invoice-qr"
            qrTestID="topup-invoice-qr"
            secondary
            onCopy={() => copyVal && void copyText(copyVal)}
          />
        ) : !top.topupInvoiceIsBusy && top.topupInvoiceError ? (
          H.notice(top.topupInvoiceError)
        ) : (
          H.loading(t("topupFetchingInvoice"))
        ),
      )}
    </AppScreen>
  );
}
export function TopupNoAmountScreen() {
  const { t } = RM.useTranslation();
  const copyText = useCopyText();
  const target = (
    useEffectiveProfile().effectiveMyLightningAddress ?? ""
  ).trim();
  return (
    <AppScreen route={{ kind: "topupNoAmount" }}>
      {target ? (
        <QrCopy
          value={target}
          label={U.formatShortLightningAddress(target)}
          onCopy={() => void copyText(target)}
        />
      ) : (
        H.empty(t("topupNoAmountMissingAddress"))
      )}
    </AppScreen>
  );
}
export function AutoPayLimitScreen() {
  const { t } = RM.useTranslation();
  const bot = Nav.useTabsAtBottom();
  const [limit, setLimit] = Links.useAtom(SW.lightningInvoiceAutoPayLimitAtom);
  const [amt, setAmt] = useState(() => (limit > 0 ? String(limit) : ""));
  const input = RW.useAmountInputKeypad({
    amount: amt,
    onAmountChange: setAmt,
    displayAmounts: RM.useDisplayAmounts(),
    readClipboardText,
  });
  const sat = H.parsePositiveSat(amt);
  return (
    <AppScreen route={{ kind: "advancedAutoPayLimit" }}>
      {H.col(
        { flexGrow: 1, gap: "$md" },
        <AmountKeypad amount={amt} input={input} />,
        H.btn(
          t("saveChanges"),
          () => sat > 0 && (setLimit(sat), Nav.openTab("settings", bot)),
          { testID: "auto-pay-limit-save", disabled: sat <= 0 },
        ),
      )}
    </AppScreen>
  );
}
export function ReceiveMethodScreen() {
  const { t } = RM.useTranslation();
  const [method, setMethod] = Links.useAtom(SW.receiveMethodAtom);
  return (
    <AppScreen route={{ kind: "settingsReceiveMethod" }}>
      {H.sec(
        { grouped: true },
        ...U.RECEIVE_METHODS.map((m) =>
          H.lr(t(U.RECEIVE_METHOD_LABEL_KEYS[m]), {
            key: m,
            testID: `receive-method-${m}`,
            description: t(U.RECEIVE_METHOD_HINT_KEYS[m]),
            selected: method === m,
            onPress: () => setMethod(m),
            chevron: false,
          }),
        ),
      )}
    </AppScreen>
  );
}
const TxAvatar = (p: {
  h: RW.TransactionHistory;
  it: LW.TransactionItem;
  size?: "md" | "lg";
}) => {
  const c = p.it.contactId ? p.h.contactsById.get(p.it.contactId) : null;
  return (
    <UI.Avatar
      name={c?.name || p.h.buildTitle(p.it)}
      uri={
        c
          ? (contactPictureUrl(c.npub, p.h.nostrPictureByNpub) ?? undefined)
          : undefined
      }
      icon={c ? undefined : p.it.category === "lightning" ? "Zap" : "Bean"}
      size={p.size}
    />
  );
};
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
  return H.col(
    { testID: p.testID, opacity: p.faded ? UI.opacity.disabled : 1 },
    H.lr(p.title, {
      leading: p.leading,
      chevron: false,
      onPress: p.onPress,
      description: H.col(
        "$xxs",
        ...p.notes.map((n, key) =>
          H.txt(n.text, {
            key,
            variant: "caption",
            color: "$colorSubtle",
            numberOfLines: n.lines,
            testID: n.testID,
          }),
        ),
        H.row(
          { gap: "$sm", flexWrap: "wrap", alignItems: "center" },
          H.cap(p.timeText),
          p.meta,
        ),
      ),
      trailing: H.txt(p.amount, {
        variant: "label",
        bold: true,
        color: p.amountColor ?? "$colorStrong",
        fontVariant: ["tabular-nums"],
      }),
    }),
  );
}
const TransactionRow = memo(function TransactionRow({
  history: h,
  item: it,
  onSelect,
}: {
  history: RW.TransactionHistory;
  item: LW.TransactionItem;
  onSelect: (id: string) => void;
}) {
  const onPress = cb(() => onSelect(it.id), [it.id, onSelect]);
  const title = h.buildTitle(it);
  const reqSt = h.getRequestStatus(it);
  const prob = h.buildProblemStatusPill(it, reqSt);
  const lnMsg = RW.readLnurlSuccessMessage(it);
  const recId = RP.readRecurringRunRef(it.details)?.recurringPaymentId ?? null;
  return (
    <HistoryRow
      testID="transaction-card"
      faded={
        reqSt === "declined" ||
        it.status === "declined" ||
        it.status === "error" ||
        it.hiddenReason !== null ||
        it.isReturned
      }
      leading={<TxAvatar h={h} it={it} />}
      title={title}
      notes={[
        ...(it.note && it.note !== title ? [{ text: it.note, lines: 2 }] : []),
        ...(lnMsg ? [{ text: lnMsg, lines: 2 }] : []),
      ]}
      timeText={h.formatTimeText(it.createdAtSec)}
      meta={
        <>
          {recId &&
            H.pill(
              h.recurringIntervalById.get(recId) ??
                h.t("recurringPaymentTitle"),
              "neutral",
              { testID: "transaction-recurring-pill" },
            )}
          {prob && H.pill(prob.label, prob.tone)}
        </>
      }
      amount={RW.historyAmountText(h, it)}
      amountColor={it.direction === "in" ? "$accentText" : "$colorStrong"}
      onPress={onPress}
    />
  );
});
const heading = (title: string) =>
  H.row(
    { alignItems: "center", minHeight: "$controlSm" },
    H.txt(title, {
      variant: "title",
      bold: true,
      color: "$colorStrong",
      role: "heading",
      flex: 1,
    }),
  );
function RecurringPayments() {
  const { lang, t } = RM.useTranslation();
  const { push } = Nav.useNavigate();
  const orders = RW.useRecurringPaymentOrders();
  const contacts = RC.useContactSummaries();
  const mintBals = RW.useWalletInventory().balances.perMint;
  const {
    displayCurrency,
    fiatRates,
    formatDisplayedAmountParts: formatSat,
  } = RM.useDisplayAmounts();
  const addLbl = t("recurringPaymentNewTitle");
  return H.col(
    "$sm",
    heading(t("recurringPaymentsTitle")),
    H.sec(
      { grouped: true },
      ...orders.map((o) => {
        const st = RP.recurringOrderState(o);
        const sat = RP.recurringAmountSat(o.amount, fiatRates);
        const bal = mintBals.find((e) => e.mint === o.mintUrl)?.amount ?? 0;
        const due = `${U.formatChatDayLabel(o.schedule.nextDueAtSec * 1000, lang, t)} ${U.formatClockTime(o.schedule.nextDueAtSec, lang)}`;
        return (
          <HistoryRow
            key={o.id}
            testID="recurring-order-card"
            faded={st !== "active"}
            leading={
              <ContactSummaryAvatar contact={contacts.get(o.contactId)} />
            }
            title={RW.recurringRecipientLabel(o, contacts)}
            notes={
              o.note
                ? [{ text: o.note, lines: 1, testID: "recurring-order-note" }]
                : []
            }
            timeText={
              st === "paused"
                ? t("recurringStatusPaused")
                : H.sub(t("recurringNextAt"), due)
            }
            meta={
              <>
                {H.pill(
                  LW.describeRecurringInterval(o.schedule.interval, t),
                  "neutral",
                )}
                {st === "active" &&
                  sat !== null &&
                  bal < sat &&
                  H.txt(t("recurringInsufficientFundsHint"), {
                    variant: "caption",
                    color: "$warningText",
                    testID: "recurring-underfunded-hint",
                  })}
              </>
            }
            amount={LW.formatRecurringAmountText(o.amount, {
              displayCurrency,
              fiatRates,
              formatSat,
              lang,
            })}
            onPress={() => push({ kind: "recurringPayment", id: o.id })}
          />
        );
      }),
      H.lr(H.txt(addLbl, { bold: true, color: "$accentText" }), {
        leading: <UI.Avatar name={addLbl} icon="Plus" tone="accent" />,
        description: !orders.length ? t("recurringEmptyHint") : undefined,
        accessibilityLabel: addLbl,
        chevron: false,
        testID: "recurring-add-button",
        onPress: () => push({ kind: "recurringPaymentNew" }),
      }),
    ),
  );
}
type HistItem = {
  key: string;
  entry: LW.HistoryEntry;
  dayAtMs: number | undefined;
  lastInDay: boolean;
};
const histKey = (i: HistItem) => i.key;
export function WalletHistoryScreen() {
  const history = RW.useTransactionHistory();
  const { lang, t } = RM.useTranslation();
  const { push } = Nav.useNavigate();
  const openTx = cb(
    (id: string) =>
      push({ kind: "transaction", id: Lsync.TransactionId.orThrow(id) }),
    [push],
  );
  const listItems = useMemo<HistItem[]>(() => {
    const days = history.entries.map((e) =>
      new Date(LW.historyEntryTime(e) * 1000).toDateString(),
    );
    return history.entries.map((entry, i) => ({
      key:
        entry.kind === "onchainTransfer"
          ? `onchain:${entry.transfer.id}`
          : `tx:${entry.item.id}`,
      entry,
      dayAtMs:
        days[i - 1] === days[i] ? undefined : LW.historyEntryTime(entry) * 1000,
      lastInDay: days[i + 1] !== days[i],
    }));
  }, [history.entries]);
  const renderItem = cb(
    (it: HistItem): ReactElement =>
      H.col(
        { paddingBottom: it.lastInDay ? "$sm" : "$none" },
        <UI.GroupedSectionRow
          title={
            it.dayAtMs === undefined
              ? undefined
              : U.formatChatDayLabel(it.dayAtMs, lang, t)
          }
          first={it.dayAtMs !== undefined}
          last={it.lastInDay}
        >
          {it.entry.kind === "onchainTransfer" ? (
            <OnchainTransferRow transfer={it.entry.transfer} />
          ) : (
            <TransactionRow
              history={history}
              item={it.entry.item}
              onSelect={openTx}
            />
          )}
        </UI.GroupedSectionRow>,
      ),
    [history, lang, openTx, t],
  );
  const header = useMemo(
    () =>
      H.col(
        { gap: "$xxl", paddingBottom: "$sm" },
        <RecurringPayments />,
        heading(t("transactionsTitle")),
      ),
    [t],
  );
  const empty = useMemo(
    () =>
      H.sec(
        { grouped: true },
        H.txt(t("paymentsHistoryEmpty"), {
          color: "$colorSubtle",
          paddingVertical: "$md",
        }),
      ),
    [t],
  );
  return (
    <AppScreen route={{ kind: "walletHistory" }} fill>
      <UI.VirtualList
        data={listItems}
        keyOf={histKey}
        renderItem={renderItem}
        header={header}
        empty={empty}
        gap="none"
      />
    </AppScreen>
  );
}
const txIdOf = (r: Lsync.TransactionRecord) => r.id;
export function TransactionScreen() {
  const { t } = RM.useTranslation();
  const route = Nav.useRoute("transaction");
  const recs = useLiveValue<ReadonlyArray<Lsync.TransactionRecord> | null>(
    RM.useTransactionsRepository(),
    null,
  );
  const res = Nav.useRouteItem("transaction", "id", recs, txIdOf);
  const history = RW.useTransactionHistory();
  const item =
    res._tag === "Found"
      ? (history.transactionsById.get(res.value.id) ?? null)
      : null;
  return H.itemScreen(
    route,
    R_WALLET,
    res._tag === "NotFound",
    item ? <TransactionDetail history={history} item={item} /> : null,
    t("loading"),
  );
}
function TransactionDetail({
  history: h,
  item: it,
}: {
  history: RW.TransactionHistory;
  item: LW.TransactionItem;
}) {
  const { lang, t } = RM.useTranslation();
  const copyText = useCopyText();
  const { push } = Nav.useNavigate();
  const setPrefill = Links.useAtomSet(SW.recurringPaymentPrefillAtom);
  const details = useMemo(() => h.buildDetailEntries(it), [h, it]);
  const prob = h.buildProblemStatusPill(it, h.getRequestStatus(it));
  const recId = RP.readRecurringRunRef(it.details)?.recurringPaymentId ?? null;
  const rep = recId ? null : LW.readRepeatablePayment(it, h.contactsById);
  return H.col(
    { gap: "$xl", paddingTop: "$sm" },
    H.ctr(
      "$sm",
      <TxAvatar h={h} it={it} size="lg" />,
      H.txt(h.buildTitle(it), { variant: "title", textAlign: "center" }),
      <UnitCyclePressable cycles={!it.unit || it.unit === "sat"}>
        {H.txt(RW.signedAmountText(h, it), {
          variant: "amount",
          color: it.direction === "in" ? "$accentText" : "$colorStrong",
          textAlign: "center",
          fontVariant: ["tabular-nums"],
          testID: "transaction-amount",
        })}
      </UnitCyclePressable>,
      prob && H.pill(prob.label, prob.tone, { size: undefined }),
      it.note && H.txt(it.note, { color: "$colorSubtle", textAlign: "center" }),
    ),
    H.sec(
      { grouped: true },
      H.kv(
        t("transactionWhen"),
        U.formatDateTime(it.createdAtSec * 1000, lang),
      ),
      ...details.map((f, i) =>
        H.lr(f.label, {
          key: `${f.label}:${i}`,
          trailing: H.col(
            { gap: "$xxs", alignItems: "flex-end" },
            ...f.values.map((v, key) =>
              v.copyValue
                ? H.gbtn(v.value, () => copyText(v.copyValue ?? ""), {
                    key,
                    icon: "Copy",
                    tooltip: t("copy"),
                  })
                : H.muted(v.value.replace(/^https?:\/\//u, ""), {
                    key,
                    variant: "label",
                  }),
            ),
          ),
        }),
      ),
    ),
    recId &&
      H.sbtn(
        t("recurringPaymentTitle"),
        () => push({ kind: "recurringPayment", id: recId }),
        { icon: "Repeat" },
      ),
    rep &&
      H.sbtn(
        t("recurringRepeatAction"),
        () => (setPrefill(rep), push({ kind: "recurringPaymentNew" })),
        { icon: "Repeat", testID: "transaction-repeat" },
      ),
  );
}
