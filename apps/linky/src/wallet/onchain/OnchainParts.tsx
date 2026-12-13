import type {
  OnchainTransferId,
  OnchainTransferRecord,
} from "@linky-fit/linksync";
import { useLiveValue } from "@linky-fit/linksync/react";
import { useAtomValue as useV } from "@linky-fit/linkstr-react";
import * as LW from "@linky-fit/linky-core/lib/wallet";
import * as RM from "@linky-fit/linky-core/react/misc";
import * as RW from "@linky-fit/linky-core/react/wallet";
import { platformAtom } from "@linky-fit/linky-core/state/session";
import * as SW from "@linky-fit/linky-core/state/wallet";
import * as U from "@linky-fit/linky-core/utils";
import * as oc from "@linky-fit/onchain-transfer";
import * as UI from "@linky-fit/ui";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { Keyboard, Linking, Platform } from "react-native";
import * as Helpe from "../../contacts/helpers";
import { AppScreen } from "../../navigation/AppScreen";
import * as Nav from "../../navigation/navigate";
import * as H from "../hooks";
import { DisplayAmount } from "../screens";
const idOf = (r: OnchainTransferRecord) => r.id;
const openUrl = (url: string) => void Linking.openURL(url).catch(() => {});
export function OnchainTransfersSync() {
  RW.useOnchainTransfersSync(useV(platformAtom).config.onchainOperator);
  return null;
}
function OnchainUnavailable() {
  const { t } = RM.useTranslation();
  const tabsAtBottom = Nav.useTabsAtBottom();
  return H.empty(t("onchainTransferUnavailable"), {
    icon: "Bitcoin",
    action: H.sbtn(t("wallet"), () => Nav.openTab("wallet", tabsAtBottom)),
  });
}
export function OnchainTransferRow({
  transfer: tr,
}: {
  readonly transfer: LW.OnchainTransferView;
}) {
  const { lang, t } = RM.useTranslation();
  const fmt = RM.useDisplayAmounts().formatDisplayedAmountText;
  const { push } = Nav.useNavigate();
  const { direction: dir, phase } = tr;
  const title = t(LW.ONCHAIN_TRANSFER_HISTORY_TITLE_KEYS[dir]);
  const amt = LW.onchainTransferHistoryAmount(tr);
  const fin = LW.isFinishedOnchainTransferPhase(phase);
  const done = phase === "completed";
  return H.col(
    {
      testID: "onchain-transfer-row",
      opacity: fin && !done ? UI.opacity.disabled : 1,
    },
    H.lr(title, {
      leading: <UI.Avatar name={title} icon="Bitcoin" />,
      description: H.row(
        { gap: "$sm", flexWrap: "wrap", alignItems: "center" },
        H.cap(
          fin
            ? U.formatClockTime(tr.createdAtSec, lang)
            : U.formatTimeAgo(tr.createdAtSec, lang),
        ),
        !done &&
          H.pill(
            t(LW.ONCHAIN_TRANSFER_PHASE_LABEL_KEYS[phase]),
            LW.ONCHAIN_TRANSFER_PHASE_TONES[phase],
            { testID: "onchain-transfer-phase" },
          ),
        amt === null &&
          (phase === "denied" || phase === "cancelled") &&
          H.cap(t("onchainTransferNoMoneyMoved")),
      ),
      trailing:
        amt === null
          ? null
          : H.txt(done && dir === "send" ? `− ${fmt(amt)}` : fmt(amt), {
              variant: "label",
              bold: done,
              color: !done
                ? "$colorMuted"
                : dir === "send"
                  ? "$dangerText"
                  : "$accentText",
            }),
      chevron: false,
      onPress: () => push({ kind: "onchainTransfer", id: tr.id }),
    }),
  );
}
function OnchainConfigGate({
  children,
}: {
  children: (config: oc.OnchainConfig) => ReactNode;
}) {
  const { t } = RM.useTranslation();
  const { config: appCfg, lifecycle } = useV(platformAtom);
  const shown = RW.useOnchainTransfersShown();
  const st = RW.useOnchainConfig(appCfg.onchainOperator);
  const { contactSupport } = H.useOnchainCommands();
  if (!shown || st.status === "unavailable") return <OnchainUnavailable />;
  if (st.status === "loading") return H.loading(t("loading"));
  const { config } = st;
  const support = {
    label: t("onchainTransferContactSupport"),
    onPress: () => contactSupport(null),
  };
  if (!oc.isClientVersionSupported(config, appCfg.appVersion))
    return H.col(
      "$md",
      H.notice(
        H.sub(
          t("onchainTransferUpdateRequired"),
          config.minClientVersion ?? "",
        ),
        "warning",
        Platform.OS === "web"
          ? {
              action: {
                label: t("pwaUpdateButton"),
                onPress: () => lifecycle.reload(),
              },
            }
          : undefined,
      ),
      H.lr(support.label, { icon: "MessageCircle", onPress: support.onPress }),
    );
  if (config.paused)
    return H.notice(t("onchainTransferPaused"), "warning", { action: support });
  return <>{children(config)}</>;
}
function OnchainReceive({ config }: { config: oc.OnchainConfig }) {
  const { lang, t } = RM.useTranslation();
  const fmt = RM.useDisplayAmounts().formatDisplayedAmountText;
  const { replace } = Nav.useNavigate();
  const transfers = RW.useOnchainTransfers();
  const { requestOnchainTransfer } = H.useOnchainCommands();
  const req = useRef(false);
  const [done, setDone] = useState(false);
  const showAddr = H.useSingleFlight(async () => {
    if (req.current) return;
    const open = LW.openOnchainReceive(transfers);
    if (open) replace({ kind: "onchainTransfer", id: open.id });
    else if (
      !(await requestOnchainTransfer(
        { direction: "receive", amount: null, payoutAddress: "" },
        config,
      ))
    )
      return;
    req.current = true;
    setDone(true);
  });
  const min = config.minReceiveAmount;
  if (min === undefined) return <OnchainUnavailable />;
  const pts: ReadonlyArray<readonly [UI.IconName, string]> = [
    ["Clock", t("onchainReceiveIntroSettlement")],
    [
      "Bitcoin",
      H.sub(
        t("onchainReceiveIntroRange"),
        fmt(min),
        fmt(config.maxReceiveAmount),
      ),
    ],
    [
      "Coins",
      H.sub(
        t("onchainReceiveIntroFee"),
        LW.formatServiceFeePercent(
          oc.serviceFeeBasisPoints(config, "receive"),
          lang,
        ),
      ),
    ],
    ["ArrowDownToLine", t("onchainReceiveIntroRefund")],
  ];
  return H.col(
    "$lg",
    H.col(
      { gap: "$lg", paddingVertical: "$md" },
      ...pts.map(([icon, text]) =>
        H.row(
          { key: icon, gap: "$md", alignItems: "flex-start" },
          <UI.Icon name={icon} color="$colorMuted" />,
          H.txt(text, { flex: 1 }),
        ),
      ),
    ),
    H.btn(t("onchainReceiveShowAddress"), showAddr.run, {
      icon: "QrCode",
      loading: showAddr.busy || done,
      testID: "onchain-receive-show-address",
    }),
  );
}
export function OnchainReceiveScreen() {
  return (
    <AppScreen route={{ kind: "onchainReceive" }}>
      <OnchainConfigGate>
        {(config) => <OnchainReceive config={config} />}
      </OnchainConfigGate>
    </AppScreen>
  );
}
function OnchainSendForm(p: {
  config: oc.OnchainConfig;
  payableSat: number;
  prefill: SW.OnchainSendPrefill | null;
  onSubmit: (draft: LW.NewOnchainTransferDraft) => Promise<boolean>;
}) {
  const { t } = RM.useTranslation();
  const fmt = RM.useDisplayAmounts().formatDisplayedAmountText;
  const bps = oc.serviceFeeBasisPoints(p.config, "send");
  const total = (a: number) => oc.amountWithServiceFee(a, bps);
  const amts = [...p.config.amounts].sort((a, b) => a - b);
  const ok = amts.filter((a) => total(a) <= p.payableSat);
  const scanned = p.prefill?.amount ?? null;
  const [amount, setAmount] = useState<number | null>(() =>
    scanned !== null && ok.includes(scanned) ? scanned : (ok.at(-1) ?? null),
  );
  const [addr, setAddr] = useState(p.prefill?.payoutAddress ?? "");
  const unavail = scanned !== null && scanned !== amount ? scanned : null;
  const [checked, setChecked] = useState(false);
  const req = useRef(false);
  const [done, setDone] = useState(false);
  const draft: LW.NewOnchainTransferDraft = {
    direction: "send",
    amount,
    payoutAddress: addr,
  };
  const problem = LW.newOnchainTransferProblem(draft, p.config);
  const blocked = problem !== null || (unavail !== null && !checked);
  const idx = amount === null ? -1 : ok.indexOf(amount);
  const step = (d: -1 | 1) => {
    const n = ok[idx + d];
    if (n !== undefined) setAmount(n);
  };
  const submit = H.useSingleFlight(async () => {
    if (blocked || req.current) return;
    Keyboard.dismiss();
    if (!(await p.onSubmit(draft))) return;
    req.current = true;
    setDone(true);
  });
  return H.col(
    "$lg",
    H.txt(t("onchainSendArrivalNotice"), { color: "$colorSubtle" }),
    unavail !== null && (
      <>
        {H.notice(
          H.sub(t("onchainSendAmountUnavailable"), fmt(unavail)),
          "warning",
          {
            description: t("onchainSendAmountUnavailableHint"),
          },
        )}
        {H.lr(t("onchainSendDifferentAmountChecked"), {
          trailing: (
            <UI.Switch
              accessibilityLabel={t("onchainSendDifferentAmountChecked")}
              value={checked}
              onValueChange={setChecked}
            />
          ),
        })}
      </>
    ),
    amount === null
      ? H.notice(
          H.sub(t("onchainSendMinimum"), fmt(total(amts[0] ?? 0))),
          "warning",
        )
      : H.col(
          { alignItems: "center", gap: "$xs", paddingVertical: "$lg" },
          H.row(
            { alignItems: "center", gap: "$lg" },
            H.ibtn("Minus", t("onchainSendLowerAmount"), () => step(-1), {
              variant: "secondary",
              disabled: idx <= 0,
              testID: "onchain-transfer-amount-down",
            }),
            <DisplayAmount
              amount={amount}
              size="lg"
              testID="onchain-transfer-amount"
            />,
            H.ibtn("Plus", t("onchainSendHigherAmount"), () => step(1), {
              variant: "secondary",
              disabled: idx >= ok.length - 1,
              testID: "onchain-transfer-amount-up",
            }),
          ),
          H.cap(
            H.sub(t("onchainSendFeeCaption"), fmt(total(amount) - amount)),
            {
              testID: "onchain-transfer-fee",
            },
          ),
        ),
    H.field(t("onchainSendPayoutAddress"), addr, setAddr, {
      ...H.RAW,
      error:
        problem === "payoutAddressInvalid"
          ? t("onchainTransferAddressInvalid")
          : undefined,
      onSubmitEditing: () => void submit.run(),
      testID: "onchain-transfer-payoutAddress",
    }),
    H.btn(t("onchainSendSubmit"), submit.run, {
      disabled: blocked || done,
      loading: submit.busy || done,
      testID: "onchain-transfer-continue",
    }),
  );
}
export function OnchainSendScreen() {
  const { t } = RM.useTranslation();
  const { mainMintUrl } = useV(platformAtom).config;
  const { loaded } = RW.useWalletInventory();
  const { cashuBalanceAfterMelt } = RW.useWalletBalance(mainMintUrl);
  const { requestOnchainTransfer } = H.useOnchainCommands();
  const stRef = useRef<"idle" | "running" | "requested">("idle");
  const [idle, setIdle] = useState(true);
  const submit = useCallback(
    async (draft: LW.NewOnchainTransferDraft, cfg: oc.OnchainConfig) => {
      if (stRef.current !== "idle") return false;
      stRef.current = "running";
      setIdle(false);
      let ok = false;
      try {
        return (ok = await requestOnchainTransfer(draft, cfg));
      } finally {
        stRef.current = ok ? "requested" : "idle";
        setIdle(!ok);
      }
    },
    [requestOnchainTransfer],
  );
  const prefill = H.useHeldWhile(useV(SW.onchainSendPrefillAtom), !idle);
  return (
    <AppScreen route={{ kind: "onchainSend" }}>
      <OnchainConfigGate>
        {(cfg) =>
          loaded ? (
            <OnchainSendForm
              key={prefill ? `${prefill.payoutAddress} ${prefill.amount}` : ""}
              config={cfg}
              payableSat={cashuBalanceAfterMelt}
              prefill={prefill}
              onSubmit={(d) => submit(d, cfg)}
            />
          ) : (
            H.loading(t("loading"))
          )
        }
      </OnchainConfigGate>
    </AppScreen>
  );
}
const CopyAddr = (p: {
  address: string;
  onCopy: (s: string) => void;
  testID: string;
}) => (
  <UI.Pressable
    aria-label={RM.useTranslation().t("copy")}
    alignSelf="center"
    onPress={() => p.onCopy(p.address)}
    testID={p.testID}
  >
    {H.txt(U.groupAddress(p.address), {
      mono: true,
      textAlign: "center",
      userSelect: "text",
    })}
  </UI.Pressable>
);
function OnchainTransfer({
  transfer: tr,
}: {
  transfer: LW.OnchainTransferView;
}) {
  const { lang, t } = RM.useTranslation();
  const {
    displayCurrency,
    fiatRates,
    formatDisplayedAmountText: fmt,
  } = RM.useDisplayAmounts();
  const { config } = useV(platformAtom);
  const cfgSt = RW.useOnchainConfig(config.onchainOperator);
  const copyText = Helpe.useCopyText();
  const shareText = Helpe.useShareText();
  const { cashuBalanceAfterMelt, cashuIsBusy } = RW.useWalletBalance(
    config.mainMintUrl,
  );
  const paidRun = useV(SW.paidOnchainSendIdsAtom).includes(tr.id);
  const { cancelOnchainTransfer, contactSupport, sendOnchainTransferPayment } =
    H.useOnchainCommands();
  const checkPayout = RW.useOnchainPayoutCheck();
  const cancel = H.useSingleFlight(() => cancelOnchainTransfer(tr));
  const [confirming, setConfirming] = useState(false);
  const amountText: LW.AmountText = {
    ...U.makeExactAmountText({
      displayCurrency,
      fiatRates,
      formatDisplayedAmountText: fmt,
      lang,
    }),
    display: fmt,
  };
  const cfg = cfgSt.status === "ready" ? cfgSt.config : null;
  const explorer = cfg?.explorerUrl ?? null;
  const canPay = tr.sendAmount <= cashuBalanceAfterMelt;
  const sendBusy = cashuIsBusy || paidRun;
  const { direction, phase, update } = tr;
  const send = direction === "send";
  const onCopy = (s: string) => void copyText(s);
  const canCancel =
    oc.canUserCancel(phase) && !(sendBusy && LW.isOnchainSendUnpaid(tr));
  const termsKnown = !tr.anyAmount || update?.receivedAmount !== undefined;
  const ocFmt = send ? amountText.display : amountText.exact;
  const bad = LW.UNSUCCESSFUL_PHASES.has(phase);
  const rx = send || bad ? update?.receivedAmount : undefined;
  const ref = phase === "refunded" ? update?.refundAmount : undefined;
  const cred = !send && phase === "completed" ? tr.amount : undefined;
  const depQr =
    tr.depositAddress === null
      ? null
      : tr.anyAmount
        ? tr.depositAddress
        : oc.bitcoinPaymentUri(tr.depositAddress, tr.sendAmount);
  const moved: Array<readonly [string, string, string]> = [];
  if (rx !== undefined)
    moved.push([
      t(send ? "onchainTransferPaid" : "onchainReceiveDeposited"),
      ocFmt(rx),
      "onchain-transfer-received",
    ]);
  if (ref !== undefined)
    moved.push([
      t("onchainTransferRefunded"),
      ocFmt(ref),
      "onchain-transfer-refunded",
    ]);
  if (cred !== undefined)
    moved.push([
      t("onchainReceiveAddedToBalance"),
      fmt(cred),
      "onchain-transfer-credited",
    ]);
  const txid = update?.txid ?? tr.foundPayoutTxid;
  const refTx = update?.refundTxid;
  const links: Array<readonly [string, () => void, string]> = [];
  if (send && tr.payoutAddress !== null && explorer !== null)
    links.push([
      t("onchainSendOpenAddress"),
      () => {
        if (!cfg || tr.payoutAddress === null) return;
        openUrl(oc.explorerAddressUrl(cfg.explorerUrl, tr.payoutAddress));
        checkPayout(tr.payoutAddress, cfg.explorerUrl);
      },
      "onchain-transfer-payout-explorer",
    ]);
  if (explorer !== null && txid)
    links.push([
      t("onchainTransferViewTransaction"),
      () => openUrl(oc.explorerTxUrl(explorer, txid)),
      "onchain-transfer-tx",
    ]);
  if (explorer !== null && refTx)
    links.push([
      t("onchainTransferViewRefund"),
      () => openUrl(oc.explorerTxUrl(explorer, refTx)),
      "onchain-transfer-tx",
    ]);
  return H.col(
    "$lg",
    H.col(
      "$md",
      !(phase === "awaitingDeposit" && tr.anyAmount) &&
        H.notice(
          t(LW.ONCHAIN_TRANSFER_PHASE_LABEL_KEYS[phase]),
          LW.ONCHAIN_TRANSFER_PHASE_TONES[phase],
          {
            description: LW.phaseHint(tr, sendBusy, t, amountText) ?? undefined,
          },
        ),
      LW.isOnchainSendUnpaid(tr) &&
        H.col(
          "$xs",
          H.btn(
            H.sub(t("onchainSendPay"), fmt(tr.sendAmount)),
            () => cfg && !paidRun && sendOnchainTransferPayment(tr, cfg),
            {
              icon: "Send",
              loading: sendBusy,
              disabled: !canPay || sendBusy,
              testID: "onchain-transfer-send",
            },
          ),
          !canPay && H.cap(t("payInsufficient"), true),
        ),
      phase === "awaitingDeposit" &&
        tr.depositAddress !== null &&
        depQr !== null &&
        H.col(
          { gap: "$md", alignItems: "center" },
          <UI.QRCode
            value={depQr}
            accessibilityLabel={t("onchainReceiveDepositQr")}
            badge="Copy"
            onPress={() => onCopy(depQr)}
            testID="onchain-transfer-deposit-qr"
          />,
          <CopyAddr
            address={tr.depositAddress}
            onCopy={onCopy}
            testID="onchain-transfer-deposit-address"
          />,
          Helpe.canShareText() &&
            H.sbtn(t("share"), () => shareText(depQr), {
              icon: "Share2",
              testID: "onchain-transfer-deposit-share",
            }),
        ),
    ),
    moved.length > 0 &&
      H.sec(undefined, ...moved.map(([ti, v, id]) => H.kv(ti, v, id))),
    termsKnown &&
      H.sec(
        bad ? t("onchainTransferOriginalTerms") : undefined,
        H.kv(
          t("onchainTransferYouGet"),
          ocFmt(tr.amount),
          "onchain-transfer-amount",
        ),
      ),
    send &&
      tr.payoutAddress !== null &&
      H.col(
        { gap: "$xs", alignItems: "center" },
        H.cap(t("onchainSendToAddress")),
        <CopyAddr
          address={tr.payoutAddress}
          onCopy={onCopy}
          testID="onchain-transfer-payout-address"
        />,
      ),
    ...links.map(([ti, onPress, testID]) =>
      H.lr(ti, {
        key: ti,
        icon: "ArrowUpRight",
        chevron: false,
        onPress,
        testID,
      }),
    ),
    canCancel &&
      H.sbtn(t("onchainTransferCancel"), () => setConfirming(true), {
        icon: "X",
        testID: "onchain-transfer-cancel",
      }),
    bad &&
      H.lr(t("onchainTransferContactSupport"), {
        icon: "MessageCircle",
        onPress: () => contactSupport(tr.id),
        testID: "onchain-transfer-support",
      }),
    confirming &&
      canCancel &&
      H.dlg({
        off: () => setConfirming(false),
        title: t("onchainTransferCancelTitle"),
        description: t("onchainTransferCancelBody"),
        actions: (
          <>
            {H.btn(
              t("onchainTransferCancel"),
              () => (setConfirming(false), void cancel.run()),
              { variant: "danger", testID: "onchain-transfer-cancel-confirm" },
            )}
            {H.sbtn(t("onchainTransferKeep"), () => setConfirming(false))}
          </>
        ),
      }),
  );
}
export function OnchainTransferScreen() {
  const { t } = RM.useTranslation();
  const route = Nav.useRoute("onchainTransfer");
  const records = useLiveValue<ReadonlyArray<OnchainTransferRecord> | null>(
    RM.useOnchainTransfersRepository(),
    null,
  );
  const res = Nav.useRouteItem("onchainTransfer", "id", records, idOf);
  const transfers = RW.useOnchainTransfers();
  const id: OnchainTransferId | null =
    res._tag === "Found" ? res.value.id : null;
  H.useObserveOpenTransfer(id);
  const tr = id === null ? null : (transfers.find((v) => v.id === id) ?? null);
  return H.itemScreen(
    route,
    { kind: "wallet" },
    res._tag === "NotFound",
    tr ? <OnchainTransfer transfer={tr} /> : null,
    t("loading"),
    { title: tr ? t(LW.ONCHAIN_TRANSFER_TITLE_KEYS[tr.direction]) : undefined },
  );
}
