import type {
  OnchainTransferId,
  OnchainTransferRecord,
} from "@linky-fit/linksync";
import { useLiveValue } from "@linky-fit/linksync/react";
import { useAtomValue } from "@linky-fit/linkstr-react";
import * as labels from "@linky-fit/linky-core/lib/onchainTransferLabels";
import * as transfersLib from "@linky-fit/linky-core/lib/onchainTransfers";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useOnchainTransfersRepository } from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useOnchainPayoutCheck } from "@linky-fit/linky-core/react/wallet/useOnchainPayoutCheck";
import {
  useOnchainConfig,
  useOnchainTransfersSync,
} from "@linky-fit/linky-core/react/wallet/useOnchainTransferCommands";
import {
  useOnchainTransfers,
  useOnchainTransfersShown,
} from "@linky-fit/linky-core/react/wallet/useOnchainTransfers";
import {
  useWalletBalance,
  useWalletInventory,
} from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  onchainSendPrefillAtom,
  paidOnchainSendIdsAtom,
  type OnchainSendPrefill,
} from "@linky-fit/linky-core/state/wallet/onchainTransfers";
import { makeExactAmountText } from "@linky-fit/linky-core/utils/exactAmountText";
import {
  formatClockTime,
  formatTimeAgo,
  groupAddress,
} from "@linky-fit/linky-core/utils/formatting";
import * as oc from "@linky-fit/onchain-transfer";
import * as UI from "@linky-fit/ui";
import { Redirect } from "expo-router";
import {
  useCallback,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Keyboard, Linking, Platform } from "react-native";
import {
  canShareText,
  useCopyText,
  useShareText,
} from "../../contacts/clipboard";
import { AppScreen } from "../../navigation/AppScreen";
import {
  openTab,
  useNavigate,
  useRoute,
  useRouteItem,
  useTabsAtBottom,
} from "../../navigation/navigate";
import { routePath, upOf } from "../../navigation/routes";
import { DisplayAmount } from "../DisplayAmount";
import { useHeldWhile } from "../useHeldWhile";
import { useSingleFlight } from "../useSingleFlight";
import { useObserveOpenTransfer, useOnchainCommands } from "./openTransfer";

type BtnP = Omit<ComponentProps<typeof UI.Button>, "children" | "onPress">;
const idOf = (r: OnchainTransferRecord) => r.id;
const openUrl = (url: string) => void Linking.openURL(url).catch(() => {});
const RAW = {
  autoCapitalize: "none",
  autoCorrect: false,
  spellCheck: false,
} as const;
const cap = (
  s: string,
  p?: { readonly center?: boolean; readonly testID?: string },
) => (
  <UI.Text
    variant="caption"
    color="$colorMuted"
    textAlign={p?.center ? "center" : undefined}
    testID={p?.testID}
  >
    {s}
  </UI.Text>
);
const btn = (label: string, onPress: () => void, p?: BtnP) => (
  <UI.Button onPress={onPress} {...p}>
    {label}
  </UI.Button>
);
const sbtn = (label: string, onPress: () => void, p?: BtnP) =>
  btn(label, onPress, { variant: "secondary", ...p });

export function OnchainTransfersSync() {
  useOnchainTransfersSync(useAtomValue(platformAtom).config.onchainOperator);
  return null;
}

function OnchainUnavailable() {
  const { t } = useTranslation();
  const tabsAtBottom = useTabsAtBottom();
  return (
    <UI.EmptyState
      icon="Bitcoin"
      title={t("onchainTransferUnavailable")}
      action={sbtn(t("wallet"), () => openTab("wallet", tabsAtBottom))}
    />
  );
}

export function OnchainTransferRow({
  transfer,
}: {
  readonly transfer: transfersLib.OnchainTransferView;
}) {
  const { lang, t } = useTranslation();
  const { formatDisplayedAmountText: fmt } = useDisplayAmounts();
  const { push } = useNavigate();
  const { direction, phase } = transfer;
  const title = t(labels.ONCHAIN_TRANSFER_HISTORY_TITLE_KEYS[direction]);
  const amount = labels.onchainTransferHistoryAmount(transfer);
  const finished = transfersLib.isFinishedOnchainTransferPhase(phase);
  const completed = phase === "completed";
  return (
    <UI.Stack
      testID="onchain-transfer-row"
      opacity={finished && !completed ? UI.opacity.disabled : 1}
    >
      <UI.ListRow
        leading={<UI.Avatar name={title} icon="Bitcoin" />}
        title={title}
        description={
          <UI.Row gap="$sm" flexWrap="wrap" alignItems="center">
            {cap(
              finished
                ? formatClockTime(transfer.createdAtSec, lang)
                : formatTimeAgo(transfer.createdAtSec, lang),
            )}
            {!completed && (
              <UI.Pill
                size="sm"
                label={t(labels.ONCHAIN_TRANSFER_PHASE_LABEL_KEYS[phase])}
                tone={labels.ONCHAIN_TRANSFER_PHASE_TONES[phase]}
                testID="onchain-transfer-phase"
              />
            )}
            {amount === null &&
              (phase === "denied" || phase === "cancelled") &&
              cap(t("onchainTransferNoMoneyMoved"))}
          </UI.Row>
        }
        trailing={
          amount === null ? null : (
            <UI.Text
              variant="label"
              bold={completed}
              color={
                !completed
                  ? "$colorMuted"
                  : direction === "send"
                    ? "$dangerText"
                    : "$accentText"
              }
            >
              {completed && direction === "send"
                ? `− ${fmt(amount)}`
                : fmt(amount)}
            </UI.Text>
          )
        }
        chevron={false}
        onPress={() => push({ kind: "onchainTransfer", id: transfer.id })}
      />
    </UI.Stack>
  );
}

function OnchainConfigGate({
  children,
}: {
  readonly children: (config: oc.OnchainConfig) => ReactNode;
}) {
  const { t } = useTranslation();
  const { config: appConfig, lifecycle } = useAtomValue(platformAtom);
  const shown = useOnchainTransfersShown();
  const state = useOnchainConfig(appConfig.onchainOperator);
  const { contactSupport } = useOnchainCommands();
  if (!shown || state.status === "unavailable") return <OnchainUnavailable />;
  if (state.status === "loading")
    return <UI.LoadingState label={t("loading")} />;
  const { config } = state;
  const support = {
    label: t("onchainTransferContactSupport"),
    onPress: () => contactSupport(null),
  };
  if (!oc.isClientVersionSupported(config, appConfig.appVersion))
    return (
      <UI.Stack gap="$md">
        <UI.Notice
          tone="warning"
          title={t("onchainTransferUpdateRequired").replace(
            "{version}",
            config.minClientVersion ?? "",
          )}
          {...(Platform.OS === "web"
            ? {
                action: {
                  label: t("pwaUpdateButton"),
                  onPress: () => lifecycle.reload(),
                },
              }
            : {})}
        />
        <UI.ListRow
          icon="MessageCircle"
          title={support.label}
          onPress={support.onPress}
        />
      </UI.Stack>
    );
  if (config.paused)
    return (
      <UI.Notice
        tone="warning"
        title={t("onchainTransferPaused")}
        action={support}
      />
    );
  return <>{children(config)}</>;
}

function OnchainReceive({ config }: { readonly config: oc.OnchainConfig }) {
  const { lang, t } = useTranslation();
  const { formatDisplayedAmountText: fmt } = useDisplayAmounts();
  const { replace } = useNavigate();
  const transfers = useOnchainTransfers();
  const { requestOnchainTransfer } = useOnchainCommands();
  const requested = useRef(false);
  const [done, setDone] = useState(false);
  const showAddress = useSingleFlight(async () => {
    if (requested.current) return;
    const open = transfersLib.openOnchainReceive(transfers);
    if (open !== null) replace({ kind: "onchainTransfer", id: open.id });
    else if (
      !(await requestOnchainTransfer(
        { direction: "receive", amount: null, payoutAddress: "" },
        config,
      ))
    )
      return;
    requested.current = true;
    setDone(true);
  });
  const min = config.minReceiveAmount;
  if (min === undefined) return <OnchainUnavailable />;
  const points: ReadonlyArray<readonly [UI.IconName, string]> = [
    ["Clock", t("onchainReceiveIntroSettlement")],
    [
      "Bitcoin",
      t("onchainReceiveIntroRange")
        .replace("{min}", fmt(min))
        .replace("{max}", fmt(config.maxReceiveAmount)),
    ],
    [
      "Coins",
      t("onchainReceiveIntroFee").replace(
        "{fee}",
        labels.formatServiceFeePercent(
          oc.serviceFeeBasisPoints(config, "receive"),
          lang,
        ),
      ),
    ],
    ["ArrowDownToLine", t("onchainReceiveIntroRefund")],
  ];
  return (
    <UI.Stack gap="$lg">
      <UI.Stack gap="$lg" paddingVertical="$md">
        {points.map(([icon, text]) => (
          <UI.Row key={icon} gap="$md" alignItems="flex-start">
            <UI.Icon name={icon} color="$colorMuted" />
            <UI.Text flex={1}>{text}</UI.Text>
          </UI.Row>
        ))}
      </UI.Stack>
      {btn(t("onchainReceiveShowAddress"), () => void showAddress.run(), {
        icon: "QrCode",
        loading: showAddress.busy || done,
        testID: "onchain-receive-show-address",
      })}
    </UI.Stack>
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
  readonly config: oc.OnchainConfig;
  readonly payableSat: number;
  readonly prefill: OnchainSendPrefill | null;
  readonly onSubmit: (
    draft: transfersLib.NewOnchainTransferDraft,
  ) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const { formatDisplayedAmountText: fmt } = useDisplayAmounts();
  const feeBps = oc.serviceFeeBasisPoints(p.config, "send");
  const total = (amt: number) => oc.amountWithServiceFee(amt, feeBps);
  const amounts = [...p.config.amounts].sort((a, b) => a - b);
  const affordable = amounts.filter((a) => total(a) <= p.payableSat);
  const scanned = p.prefill?.amount ?? null;
  const [amount, setAmount] = useState<number | null>(() =>
    scanned !== null && affordable.includes(scanned)
      ? scanned
      : (affordable.at(-1) ?? null),
  );
  const [payoutAddress, setPayoutAddress] = useState(
    p.prefill?.payoutAddress ?? "",
  );
  const unavailable = scanned !== null && scanned !== amount ? scanned : null;
  const [diffChecked, setDiffChecked] = useState(false);
  const requested = useRef(false);
  const [done, setDone] = useState(false);
  const draft: transfersLib.NewOnchainTransferDraft = {
    direction: "send",
    amount,
    payoutAddress,
  };
  const problem = transfersLib.newOnchainTransferProblem(draft, p.config);
  const blocked = problem !== null || (unavailable !== null && !diffChecked);
  const idx = amount === null ? -1 : affordable.indexOf(amount);
  const step = (delta: -1 | 1) => {
    const next = affordable[idx + delta];
    if (next !== undefined) setAmount(next);
  };
  const submit = useSingleFlight(async () => {
    if (blocked || requested.current) return;
    Keyboard.dismiss();
    if (!(await p.onSubmit(draft))) return;
    requested.current = true;
    setDone(true);
  });

  return (
    <UI.Stack gap="$lg">
      <UI.Text color="$colorSubtle">{t("onchainSendArrivalNotice")}</UI.Text>
      {unavailable !== null && (
        <>
          <UI.Notice
            tone="warning"
            title={t("onchainSendAmountUnavailable").replace(
              "{amount}",
              fmt(unavailable),
            )}
            description={t("onchainSendAmountUnavailableHint")}
          />
          <UI.ListRow
            title={t("onchainSendDifferentAmountChecked")}
            trailing={
              <UI.Switch
                accessibilityLabel={t("onchainSendDifferentAmountChecked")}
                value={diffChecked}
                onValueChange={setDiffChecked}
              />
            }
          />
        </>
      )}
      {amount === null ? (
        <UI.Notice
          tone="warning"
          title={t("onchainSendMinimum").replace(
            "{min}",
            fmt(total(amounts[0] ?? 0)),
          )}
        />
      ) : (
        <UI.Stack alignItems="center" gap="$xs" paddingVertical="$lg">
          <UI.Row alignItems="center" gap="$lg">
            <UI.IconButton
              icon="Minus"
              variant="secondary"
              accessibilityLabel={t("onchainSendLowerAmount")}
              disabled={idx <= 0}
              onPress={() => step(-1)}
              testID="onchain-transfer-amount-down"
            />
            <DisplayAmount
              amount={amount}
              size="lg"
              testID="onchain-transfer-amount"
            />
            <UI.IconButton
              icon="Plus"
              variant="secondary"
              accessibilityLabel={t("onchainSendHigherAmount")}
              disabled={idx >= affordable.length - 1}
              onPress={() => step(1)}
              testID="onchain-transfer-amount-up"
            />
          </UI.Row>
          {cap(
            t("onchainSendFeeCaption").replace(
              "{fee}",
              fmt(total(amount) - amount),
            ),
            { testID: "onchain-transfer-fee" },
          )}
        </UI.Stack>
      )}
      <UI.TextField
        label={t("onchainSendPayoutAddress")}
        value={payoutAddress}
        onChangeText={setPayoutAddress}
        {...RAW}
        error={
          problem === "payoutAddressInvalid"
            ? t("onchainTransferAddressInvalid")
            : undefined
        }
        onSubmitEditing={() => void submit.run()}
        testID="onchain-transfer-payoutAddress"
      />
      {btn(t("onchainSendSubmit"), () => void submit.run(), {
        disabled: blocked || done,
        loading: submit.busy || done,
        testID: "onchain-transfer-continue",
      })}
    </UI.Stack>
  );
}

export function OnchainSendScreen() {
  const { t } = useTranslation();
  const { mainMintUrl } = useAtomValue(platformAtom).config;
  const { loaded } = useWalletInventory();
  const { cashuBalanceAfterMelt } = useWalletBalance(mainMintUrl);
  const { requestOnchainTransfer } = useOnchainCommands();
  const stateRef = useRef<"idle" | "running" | "requested">("idle");
  const [idle, setIdle] = useState(true);
  const submit = useCallback(
    async (
      draft: transfersLib.NewOnchainTransferDraft,
      config: oc.OnchainConfig,
    ): Promise<boolean> => {
      if (stateRef.current !== "idle") return false;
      stateRef.current = "running";
      setIdle(false);
      let ok = false;
      try {
        return (ok = await requestOnchainTransfer(draft, config));
      } finally {
        stateRef.current = ok ? "requested" : "idle";
        setIdle(!ok);
      }
    },
    [requestOnchainTransfer],
  );
  const prefill = useHeldWhile(useAtomValue(onchainSendPrefillAtom), !idle);
  return (
    <AppScreen route={{ kind: "onchainSend" }}>
      <OnchainConfigGate>
        {(cfg) =>
          loaded ? (
            <OnchainSendForm
              key={
                prefill === null
                  ? ""
                  : `${prefill.payoutAddress} ${prefill.amount}`
              }
              config={cfg}
              payableSat={cashuBalanceAfterMelt}
              prefill={prefill}
              onSubmit={(d) => submit(d, cfg)}
            />
          ) : (
            <UI.LoadingState label={t("loading")} />
          )
        }
      </OnchainConfigGate>
    </AppScreen>
  );
}

function CopyableAddress(p: {
  readonly address: string;
  readonly onCopy: (s: string) => void;
  readonly testID: string;
}) {
  const { t } = useTranslation();
  return (
    <UI.Pressable
      aria-label={t("copy")}
      alignSelf="center"
      onPress={() => p.onCopy(p.address)}
      testID={p.testID}
    >
      <UI.Text mono textAlign="center" userSelect="text">
        {groupAddress(p.address)}
      </UI.Text>
    </UI.Pressable>
  );
}

function OnchainTransfer({
  transfer,
}: {
  readonly transfer: transfersLib.OnchainTransferView;
}) {
  const { lang, t } = useTranslation();
  const {
    displayCurrency,
    fiatRates,
    formatDisplayedAmountText: fmt,
  } = useDisplayAmounts();
  const { config } = useAtomValue(platformAtom);
  const cfgState = useOnchainConfig(config.onchainOperator);
  const copyText = useCopyText();
  const shareText = useShareText();
  const { cashuBalanceAfterMelt, cashuIsBusy } = useWalletBalance(
    config.mainMintUrl,
  );
  const paidThisRun = useAtomValue(paidOnchainSendIdsAtom).includes(
    transfer.id,
  );
  const { cancelOnchainTransfer, contactSupport, sendOnchainTransferPayment } =
    useOnchainCommands();
  const checkPayout = useOnchainPayoutCheck();
  const cancel = useSingleFlight(() => cancelOnchainTransfer(transfer));
  const [confirming, setConfirming] = useState(false);

  const amountText: labels.AmountText = {
    ...makeExactAmountText({
      displayCurrency,
      fiatRates,
      formatDisplayedAmountText: fmt,
      lang,
    }),
    display: fmt,
  };
  const cfg = cfgState.status === "ready" ? cfgState.config : null;
  const explorer = cfg?.explorerUrl ?? null;
  const canPay = transfer.sendAmount <= cashuBalanceAfterMelt;
  const sendBusy = cashuIsBusy || paidThisRun;
  const { direction, phase, update } = transfer;
  const send = direction === "send";
  const onCopy = (s: string) => void copyText(s);
  const canCancel =
    oc.canUserCancel(phase) &&
    !(sendBusy && transfersLib.isOnchainSendUnpaid(transfer));
  const termsKnown =
    !transfer.anyAmount || update?.receivedAmount !== undefined;
  const onchainFmt = send ? amountText.display : amountText.exact;
  const received =
    send || labels.UNSUCCESSFUL_PHASES.has(phase)
      ? update?.receivedAmount
      : undefined;
  const refunded = phase === "refunded" ? update?.refundAmount : undefined;
  const credited = !send && phase === "completed" ? transfer.amount : undefined;
  const depositQr =
    transfer.depositAddress === null
      ? null
      : transfer.anyAmount
        ? transfer.depositAddress
        : oc.bitcoinPaymentUri(transfer.depositAddress, transfer.sendAmount);
  const moved: ReadonlyArray<readonly [string, string, string]> = [
    ...(received !== undefined
      ? [
          [
            t(send ? "onchainTransferPaid" : "onchainReceiveDeposited"),
            onchainFmt(received),
            "onchain-transfer-received",
          ] as const,
        ]
      : []),
    ...(refunded !== undefined
      ? [
          [
            t("onchainTransferRefunded"),
            onchainFmt(refunded),
            "onchain-transfer-refunded",
          ] as const,
        ]
      : []),
    ...(credited !== undefined
      ? [
          [
            t("onchainReceiveAddedToBalance"),
            fmt(credited),
            "onchain-transfer-credited",
          ] as const,
        ]
      : []),
  ];
  const txid = update?.txid ?? transfer.foundPayoutTxid;
  const refundTxid = update?.refundTxid;
  const extLinks: ReadonlyArray<readonly [string, () => void, string]> = [
    ...(send && transfer.payoutAddress !== null && explorer !== null
      ? [
          [
            t("onchainSendOpenAddress"),
            () => {
              if (cfg === null || transfer.payoutAddress === null) return;
              openUrl(
                oc.explorerAddressUrl(cfg.explorerUrl, transfer.payoutAddress),
              );
              checkPayout(transfer.payoutAddress, cfg.explorerUrl);
            },
            "onchain-transfer-payout-explorer",
          ] as const,
        ]
      : []),
    ...(explorer !== null && txid
      ? [
          [
            t("onchainTransferViewTransaction"),
            () => openUrl(oc.explorerTxUrl(explorer, txid)),
            "onchain-transfer-tx",
          ] as const,
        ]
      : []),
    ...(explorer !== null && refundTxid
      ? [
          [
            t("onchainTransferViewRefund"),
            () => openUrl(oc.explorerTxUrl(explorer, refundTxid)),
            "onchain-transfer-tx",
          ] as const,
        ]
      : []),
  ];

  return (
    <UI.Stack gap="$lg">
      <UI.Stack gap="$md">
        {!(phase === "awaitingDeposit" && transfer.anyAmount) && (
          <UI.Notice
            tone={labels.ONCHAIN_TRANSFER_PHASE_TONES[phase]}
            title={t(labels.ONCHAIN_TRANSFER_PHASE_LABEL_KEYS[phase])}
            description={
              labels.phaseHint(transfer, sendBusy, t, amountText) ?? undefined
            }
          />
        )}
        {transfersLib.isOnchainSendUnpaid(transfer) && (
          <UI.Stack gap="$xs">
            {btn(
              t("onchainSendPay").replace("{amount}", fmt(transfer.sendAmount)),
              () => {
                if (cfg !== null && !paidThisRun)
                  sendOnchainTransferPayment(transfer, cfg);
              },
              {
                icon: "Send",
                loading: sendBusy,
                disabled: !canPay || sendBusy,
                testID: "onchain-transfer-send",
              },
            )}
            {!canPay && cap(t("payInsufficient"), { center: true })}
          </UI.Stack>
        )}
        {phase === "awaitingDeposit" &&
          transfer.depositAddress !== null &&
          depositQr !== null && (
            <UI.Stack gap="$md" alignItems="center">
              <UI.QRCode
                value={depositQr}
                accessibilityLabel={t("onchainReceiveDepositQr")}
                badge="Copy"
                onPress={() => onCopy(depositQr)}
                testID="onchain-transfer-deposit-qr"
              />
              <CopyableAddress
                address={transfer.depositAddress}
                onCopy={onCopy}
                testID="onchain-transfer-deposit-address"
              />
              {canShareText() &&
                sbtn(t("share"), () => void shareText(depositQr), {
                  icon: "Share2",
                  testID: "onchain-transfer-deposit-share",
                })}
            </UI.Stack>
          )}
      </UI.Stack>
      {moved.length > 0 && (
        <UI.Section>
          {moved.map(([title, value, testID]) => (
            <UI.ListRow
              key={testID}
              title={title}
              value={value}
              testID={testID}
            />
          ))}
        </UI.Section>
      )}
      {termsKnown && (
        <UI.Section
          title={
            labels.UNSUCCESSFUL_PHASES.has(phase)
              ? t("onchainTransferOriginalTerms")
              : undefined
          }
        >
          <UI.ListRow
            title={t("onchainTransferYouGet")}
            value={onchainFmt(transfer.amount)}
            testID="onchain-transfer-amount"
          />
        </UI.Section>
      )}
      {send && transfer.payoutAddress !== null && (
        <UI.Stack gap="$xs" alignItems="center">
          {cap(t("onchainSendToAddress"))}
          <CopyableAddress
            address={transfer.payoutAddress}
            onCopy={onCopy}
            testID="onchain-transfer-payout-address"
          />
        </UI.Stack>
      )}
      {extLinks.map(([title, onPress, testID]) => (
        <UI.ListRow
          key={title}
          icon="ArrowUpRight"
          title={title}
          chevron={false}
          onPress={onPress}
          testID={testID}
        />
      ))}
      {canCancel &&
        sbtn(t("onchainTransferCancel"), () => setConfirming(true), {
          icon: "X",
          testID: "onchain-transfer-cancel",
        })}
      {labels.UNSUCCESSFUL_PHASES.has(phase) && (
        <UI.ListRow
          icon="MessageCircle"
          title={t("onchainTransferContactSupport")}
          onPress={() => contactSupport(transfer.id)}
          testID="onchain-transfer-support"
        />
      )}
      {confirming && canCancel && (
        <UI.Dialog
          open
          onOpenChange={(o) => {
            if (!o) setConfirming(false);
          }}
          title={t("onchainTransferCancelTitle")}
          description={t("onchainTransferCancelBody")}
          actions={
            <>
              {btn(
                t("onchainTransferCancel"),
                () => {
                  setConfirming(false);
                  void cancel.run();
                },
                {
                  variant: "danger",
                  testID: "onchain-transfer-cancel-confirm",
                },
              )}
              {sbtn(t("onchainTransferKeep"), () => setConfirming(false))}
            </>
          }
        />
      )}
    </UI.Stack>
  );
}

export function OnchainTransferScreen() {
  const { t } = useTranslation();
  const route = useRoute("onchainTransfer");
  const records = useLiveValue<ReadonlyArray<OnchainTransferRecord> | null>(
    useOnchainTransfersRepository(),
    null,
  );
  const resolved = useRouteItem("onchainTransfer", "id", records, idOf);
  const transfers = useOnchainTransfers();
  const id: OnchainTransferId | null =
    resolved._tag === "Found" ? resolved.value.id : null;
  useObserveOpenTransfer(id);
  const up = routePath(upOf(route ?? { kind: "wallet" }) ?? { kind: "wallet" });
  if (route === null || resolved._tag === "NotFound")
    return <Redirect href={up} />;
  const transfer =
    id === null ? null : (transfers.find((v) => v.id === id) ?? null);
  return (
    <AppScreen
      route={route}
      title={
        transfer === null
          ? undefined
          : t(labels.ONCHAIN_TRANSFER_TITLE_KEYS[transfer.direction])
      }
    >
      {transfer === null ? (
        <UI.LoadingState label={t("loading")} />
      ) : (
        <OnchainTransfer transfer={transfer} />
      )}
    </AppScreen>
  );
}
