import type { MintUrl } from "@linky-fit/linkshu";
import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import { MintPayButton } from "../PaymentMint";
import type {
  OnchainTransferId,
  OnchainTransferRecord,
} from "@linky-fit/linksync";
import { useLiveValue } from "@linky-fit/linksync/react";
import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  ONCHAIN_TRANSFER_PHASE_LABEL_KEYS,
  ONCHAIN_TRANSFER_PHASE_TONES,
  ONCHAIN_TRANSFER_TITLE_KEYS,
  phaseHint,
  UNSUCCESSFUL_PHASES,
  type AmountText,
} from "@linky-fit/linky-core/lib/onchainTransferLabels";
import {
  isFinishedOnchainTransferPhase,
  isOnchainSendUnpaid,
  type OnchainTransferView,
} from "@linky-fit/linky-core/lib/onchainTransfers";
import { onchainTransferEcash } from "@linky-fit/linky-core/lib/onchainTransferHistory";
import type { WriteOutcome } from "@linky-fit/linky-core/lib/storeWrite";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useOnchainTransfersRepository } from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useOnchainPayoutCheck } from "@linky-fit/linky-core/react/wallet/useOnchainPayoutCheck";
import { useOnchainConfig } from "@linky-fit/linky-core/react/wallet/useOnchainTransferCommands";
import { useSaveOnchainTransferLabel } from "@linky-fit/linky-core/react/wallet/useSaveLabel";
import { useOnchainTransfers } from "@linky-fit/linky-core/react/wallet/useOnchainTransfers";
import { useWalletBalance } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { allTransactionsAtom } from "@linky-fit/linky-core/state/wallet/history";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { paymentRequestInFlightAtom } from "@linky-fit/linky-core/state/shell/confirmations";
import { paidOnchainSendIdsAtom } from "@linky-fit/linky-core/state/wallet/onchainTransfers";
import { makeExactAmountText } from "@linky-fit/linky-core/utils/exactAmountText";
import { groupAddress } from "@linky-fit/linky-core/utils/formatting";
import {
  bitcoinPaymentUri,
  canUserCancel,
  explorerAddressUrl,
  explorerTxUrl,
} from "@linky-fit/onchain-transfer";
import {
  Button,
  Dialog,
  ListRow,
  LoadingState,
  Notice,
  Pressable,
  QRCode,
  Row,
  Section,
  Stack,
  Text,
} from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { useMemo, useState } from "react";
import { Linking } from "react-native";
import {
  canShareText,
  useCopyText,
  useShareText,
} from "../../contacts/clipboard";
import { AppScreen } from "../../navigation/AppScreen";
import { useRoute, useRouteItem } from "../../navigation/navigate";
import { routePath, upOf } from "../../navigation/routes";
import { PaymentLabelRow } from "../PaymentLabel";
import { useSingleFlight } from "../useSingleFlight";
import { useObserveOpenTransfer } from "./openTransfer";
import { useOnchainCommands } from "./useOnchainCommands";

const idOf = (record: OnchainTransferRecord) => record.id;

/** On-chain amounts in sats and bitcoin, the rest in the display unit. */
const useAmountText = (): AmountText => {
  const { lang } = useTranslation();
  const { displayCurrency, fiatRates, formatDisplayedAmountText } =
    useDisplayAmounts();
  return useMemo(
    () => ({
      ...makeExactAmountText({
        displayCurrency,
        fiatRates,
        formatDisplayedAmountText,
        lang,
      }),
      display: formatDisplayedAmountText,
    }),
    [displayCurrency, fiatRates, formatDisplayedAmountText, lang],
  );
};

const openUrl = (url: string) => void Linking.openURL(url).catch(() => {});

export interface OnchainTransferDetailProps {
  readonly transfer: OnchainTransferView;
  /** The config's explorer; null while the config is not known. */
  readonly explorerUrl: string | null;
  /** Whether the wallet can pay an on-chain send's total, moving funds between mints included. */
  readonly canPay: boolean;
  /** send: its payment is going out, or went out in this run before the history shows it. */
  readonly sendBusy: boolean;
  readonly onCancel: () => void;
  readonly onContactSupport: () => void;
  readonly onCopy: (text: string) => void;
  /** send: opens the payout address in the explorer; only then does Linky look for the payout itself. */
  readonly onOpenPayoutAddress: () => void;
  readonly onSaveLabel: (label: string | null) => Promise<WriteOutcome>;
  readonly onSend: (sourceMint?: MintUrl) => void;
}

/** What actually moved: what the operator got where it differs from the terms, what came back and, for a completed receive, what reached the balance. */
function MovedAmounts({
  transfer,
  amountText,
}: {
  readonly transfer: OnchainTransferView;
  readonly amountText: AmountText;
}) {
  const { t } = useTranslation();
  const { direction, phase, update } = transfer;
  // A receive's deposit and refund moved on-chain; the rest is Cashu.
  const onchain =
    direction === "receive" ? amountText.exact : amountText.display;
  // A receive's deposit is what the user gets plus the fee, so it is only news when it fell short or came back.
  const received =
    direction === "send" || UNSUCCESSFUL_PHASES.has(phase)
      ? update?.receivedAmount
      : undefined;
  const refunded = phase === "refunded" ? update?.refundAmount : undefined;
  const credited =
    direction === "receive" && phase === "completed"
      ? transfer.amount
      : undefined;
  if (
    received === undefined &&
    refunded === undefined &&
    credited === undefined
  )
    return null;
  return (
    <Section>
      {received === undefined ? null : (
        <ListRow
          title={t(
            direction === "send"
              ? "onchainTransferPaid"
              : "onchainReceiveDeposited",
          )}
          value={onchain(received)}
          testID="onchain-transfer-received"
        />
      )}
      {refunded === undefined ? null : (
        <ListRow
          title={t("onchainTransferRefunded")}
          value={onchain(refunded)}
          testID="onchain-transfer-refunded"
        />
      )}
      {credited === undefined ? null : (
        <ListRow
          title={t("onchainReceiveAddedToBalance")}
          value={amountText.display(credited)}
          testID="onchain-transfer-credited"
        />
      )}
    </Section>
  );
}

/** Opens the transaction in the config's explorer, in the browser. */
function ExplorerLink({
  explorerUrl,
  label,
  txid,
}: {
  readonly explorerUrl: string | null;
  readonly label: string;
  readonly txid: string | undefined;
}) {
  if (txid === undefined || explorerUrl === null) return null;
  return (
    <ListRow
      icon="ArrowUpRight"
      title={label}
      chevron={false}
      onPress={() => openUrl(explorerTxUrl(explorerUrl, txid))}
      testID="onchain-transfer-tx"
    />
  );
}

/** An address in groups of four, copied by a press. */
function CopyableAddress({
  address,
  onCopy,
  testID,
}: {
  readonly address: string;
  readonly onCopy: (text: string) => void;
  readonly testID: string;
}) {
  const { t } = useTranslation();
  return (
    <Pressable
      aria-label={t("copy")}
      alignSelf="center"
      onPress={() => onCopy(address)}
      testID={testID}
    >
      <Text mono textAlign="center" userSelect="text">
        {groupAddress(address)}
      </Text>
    </Pressable>
  );
}

/** The deposit address as a QR code and in groups of four, both copying it, and shared where the device can; a fixed amount's QR asks for the exact sats. */
function DepositInstructions({
  address,
  amount,
  onCopy,
}: {
  readonly address: string;
  /** The exact sats to deposit; null for any amount. */
  readonly amount: number | null;
  readonly onCopy: (text: string) => void;
}) {
  const { t } = useTranslation();
  const shareText = useShareText();
  const qrValue =
    amount === null ? address : bitcoinPaymentUri(address, amount);
  return (
    <Stack gap="$md" alignItems="center">
      <QRCode
        value={qrValue}
        accessibilityLabel={t("onchainReceiveDepositQr")}
        badge="Copy"
        onPress={() => onCopy(qrValue)}
        testID="onchain-transfer-deposit-qr"
      />
      <CopyableAddress
        address={address}
        onCopy={onCopy}
        testID="onchain-transfer-deposit-address"
      />
      {canShareText() ? (
        <Button
          variant="secondary"
          icon="Share2"
          onPress={() => void shareText(qrValue)}
          testID="onchain-transfer-deposit-share"
        >
          {t("share")}
        </Button>
      ) : null}
    </Stack>
  );
}

function PhaseStatus({
  transfer,
  canPay,
  sendBusy,
  onCopy,
  onSend,
  amountText,
}: Pick<
  OnchainTransferDetailProps,
  "transfer" | "canPay" | "sendBusy" | "onCopy" | "onSend"
> & { readonly amountText: AmountText }) {
  const { t } = useTranslation();
  const { phase } = transfer;
  const hint = phaseHint(transfer, sendBusy, t, amountText);
  // The address of a receive of any amount speaks for itself; what to send was told before it.
  const addressOnly = phase === "awaitingDeposit" && transfer.anyAmount;
  return (
    <Stack gap="$md">
      {addressOnly ? null : (
        <Notice
          tone={ONCHAIN_TRANSFER_PHASE_TONES[phase]}
          title={t(ONCHAIN_TRANSFER_PHASE_LABEL_KEYS[phase])}
          description={hint ?? undefined}
        />
      )}
      {isOnchainSendUnpaid(transfer) ? (
        <Stack gap="$xs">
          <Row gap="$xs">
            <MintPayButton
              key={transfer.id}
              amountSat={transfer.sendAmount}
              icon="Send"
              loading={sendBusy}
              disabled={!canPay || sendBusy}
              onPay={onSend}
              testID="onchain-transfer-send"
            >
              {t("onchainSendPay").replace(
                "{amount}",
                amountText.display(transfer.sendAmount),
              )}
            </MintPayButton>
          </Row>
          {canPay ? null : (
            <Text variant="caption" color="$colorMuted" textAlign="center">
              {t("payInsufficient")}
            </Text>
          )}
        </Stack>
      ) : null}
      {phase === "awaitingDeposit" && transfer.depositAddress !== null ? (
        <DepositInstructions
          address={transfer.depositAddress}
          amount={transfer.anyAmount ? null : transfer.sendAmount}
          onCopy={onCopy}
        />
      ) : null}
    </Stack>
  );
}

/** A transfer's phase with what it asks of the user, what moved, the terms, the addresses and transactions, and cancel or support. */
export function OnchainTransferDetail(props: OnchainTransferDetailProps) {
  const {
    transfer,
    explorerUrl,
    sendBusy,
    onCancel,
    onContactSupport,
    onCopy,
    onOpenPayoutAddress,
    onSaveLabel,
  } = props;
  const { t } = useTranslation();
  const amountText = useAmountText();
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const { direction, phase, update } = transfer;
  const send = direction === "send";
  // A cancel reaching the operator before the ecash would strand the payment.
  const canCancel =
    canUserCancel(phase) && !(sendBusy && isOnchainSendUnpaid(transfer));
  // A receive of any amount has no terms until its deposit set them.
  const termsKnown =
    !transfer.anyAmount || update?.receivedAmount !== undefined;
  // What the user gets, in sats beside the display currency for a receive, whose deposit was on-chain.
  const youGet = send ? amountText.display : amountText.exact;
  return (
    <Stack gap="$lg">
      <PhaseStatus {...props} amountText={amountText} />
      {/* Only a finished transfer is an entry of the history. */}
      {isFinishedOnchainTransferPhase(phase) ? (
        <Section grouped>
          <PaymentLabelRow label={transfer.label} onSave={onSaveLabel} />
        </Section>
      ) : null}
      <MovedAmounts transfer={transfer} amountText={amountText} />
      {termsKnown ? (
        // The fee was explained before the transfer; only what arrives matters now.
        <Section
          title={
            UNSUCCESSFUL_PHASES.has(phase)
              ? t("onchainTransferOriginalTerms")
              : undefined
          }
        >
          <ListRow
            title={t("onchainTransferYouGet")}
            value={youGet(transfer.amount)}
            testID="onchain-transfer-amount"
          />
        </Section>
      ) : null}
      {send && transfer.payoutAddress !== null ? (
        <Stack gap="$xs" alignItems="center">
          <Text variant="caption" color="$colorMuted">
            {t("onchainSendToAddress")}
          </Text>
          <CopyableAddress
            address={transfer.payoutAddress}
            onCopy={onCopy}
            testID="onchain-transfer-payout-address"
          />
        </Stack>
      ) : null}
      {send && transfer.payoutAddress !== null && explorerUrl !== null ? (
        <ListRow
          icon="ArrowUpRight"
          title={t("onchainSendOpenAddress")}
          chevron={false}
          onPress={onOpenPayoutAddress}
          testID="onchain-transfer-payout-explorer"
        />
      ) : null}
      <ExplorerLink
        explorerUrl={explorerUrl}
        label={t("onchainTransferViewTransaction")}
        txid={update?.txid ?? transfer.foundPayoutTxid ?? undefined}
      />
      <ExplorerLink
        explorerUrl={explorerUrl}
        label={t("onchainTransferViewRefund")}
        txid={update?.refundTxid}
      />
      {canCancel ? (
        <Button
          variant="secondary"
          icon="X"
          onPress={() => setConfirmingCancel(true)}
          testID="onchain-transfer-cancel"
        >
          {t("onchainTransferCancel")}
        </Button>
      ) : null}
      {UNSUCCESSFUL_PHASES.has(phase) ? (
        <ListRow
          icon="MessageCircle"
          title={t("onchainTransferContactSupport")}
          onPress={onContactSupport}
          testID="onchain-transfer-support"
        />
      ) : null}
      {/* A second tap of a double tap reopens it from behind the closing dialog; the cancel it confirmed closes it. */}
      {confirmingCancel && canCancel ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setConfirmingCancel(false);
          }}
          title={t("onchainTransferCancelTitle")}
          description={t("onchainTransferCancelBody")}
          actions={
            <>
              <Button
                variant="danger"
                onPress={() => {
                  setConfirmingCancel(false);
                  onCancel();
                }}
                testID="onchain-transfer-cancel-confirm"
              >
                {t("onchainTransferCancel")}
              </Button>
              <Button
                variant="secondary"
                onPress={() => setConfirmingCancel(false)}
              >
                {t("onchainTransferKeep")}
              </Button>
            </>
          }
        />
      ) : null}
    </Stack>
  );
}

function OnchainTransfer({
  transfer,
}: {
  readonly transfer: OnchainTransferView;
}) {
  const { config } = useAtomValue(platformAtom);
  const configState = useOnchainConfig(config.onchainOperator);
  const copyText = useCopyText();
  const { cashuBalanceAfterMelt } = useWalletBalance();
  const paying =
    useAtomValue(paymentRequestInFlightAtom)?.requestId ===
    PaymentRequestId.make(transfer.id);
  const paidThisRun = useAtomValue(paidOnchainSendIdsAtom).includes(
    transfer.id,
  );
  const { cancelOnchainTransfer, contactSupport, sendOnchainTransferPayment } =
    useOnchainCommands();
  const checkPayout = useOnchainPayoutCheck();
  const saveLabel = useSaveOnchainTransferLabel();
  const ecash = onchainTransferEcash(
    useOnchainTransfers(),
    useAtomValue(allTransactionsAtom),
  ).get(transfer.id);
  const cancel = useSingleFlight(() => cancelOnchainTransfer(transfer));
  const onchainConfig =
    configState.status === "ready" ? configState.config : null;
  return (
    <OnchainTransferDetail
      transfer={{ ...transfer, label: transfer.label ?? ecash?.label ?? null }}
      explorerUrl={onchainConfig?.explorerUrl ?? null}
      canPay={transfer.sendAmount <= cashuBalanceAfterMelt}
      sendBusy={paying || paidThisRun}
      onCancel={() => void cancel.run()}
      onContactSupport={() => contactSupport(transfer.id)}
      onCopy={(text) => void copyText(text)}
      onOpenPayoutAddress={() => {
        if (onchainConfig === null || transfer.payoutAddress === null) return;
        openUrl(
          explorerAddressUrl(onchainConfig.explorerUrl, transfer.payoutAddress),
        );
        checkPayout(transfer.payoutAddress, onchainConfig.explorerUrl);
      }}
      onSaveLabel={(label) => saveLabel(transfer.id, ecash, label)}
      onSend={(sourceMint) => {
        // A config that has not loaded pays nothing.
        if (onchainConfig !== null && !paidThisRun)
          sendOnchainTransferPayment(transfer, onchainConfig, sourceMint);
      }}
    />
  );
}

/** One on-chain transfer, titled by its direction, opened from its row or right after it was requested. */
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
  // The views derive from the same rows and may answer a moment later; a row of another peer has none.
  const transfer =
    id === null ? null : (transfers.find((view) => view.id === id) ?? null);
  return (
    <AppScreen
      route={route}
      title={
        transfer === null
          ? undefined
          : t(ONCHAIN_TRANSFER_TITLE_KEYS[transfer.direction])
      }
    >
      {transfer === null ? (
        <LoadingState label={t("loading")} />
      ) : (
        <OnchainTransfer transfer={transfer} />
      )}
    </AppScreen>
  );
}
