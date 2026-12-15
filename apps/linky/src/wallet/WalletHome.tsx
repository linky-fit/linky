import { waitingQuoteMintsAtom } from "@linky-fit/linky-core/state/wallet/npubCash";
import { useWaitingTokens } from "@linky-fit/linky-core/react/wallet/useMintTrust";
import { reviewTokenAtom } from "@linky-fit/linky-core/state/wallet/mintTrust";
import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { unfinishedOnchainTransfers } from "@linky-fit/linky-core/lib/onchainTransfers";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useOnchainTransfers } from "@linky-fit/linky-core/react/wallet/useOnchainTransfers";
import {
  useWalletBalance,
  useWalletInventory,
} from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import {
  scanCommandsAtom,
  scanIsOpenAtom,
} from "@linky-fit/linky-core/state/shell/scan";
import { normalizeMintUrl } from "@linky-fit/linky-core/utils/mint";
import {
  Button,
  Icon,
  LoadingState,
  Pill,
  Row,
  Section,
  Stack,
  useTourTarget,
} from "@linky-fit/ui";
import { useNavigate } from "../navigation/navigate";
import { DisplayAmount } from "./DisplayAmount";
import { OnchainTransferRow } from "./onchain/OnchainParts";

/** Tokens waiting for their mint; they are not part of the balance above them. */
function WalletPendingReceives() {
  const { t } = useTranslation();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { push } = useNavigate();
  const { deferredReceives } = useWalletInventory();
  if (deferredReceives.length === 0) return null;
  const total = deferredReceives.reduce((sum, { amount }) => sum + amount, 0);
  const mints = [
    ...new Set(deferredReceives.map(({ mint }) => normalizeMintUrl(mint))),
  ];
  const [onlyMint] = mints;
  return (
    <Pill
      testID="wallet-pending"
      tone="warning"
      leading={<Icon name="Clock" size="sm" color="$warningText" />}
      label={t("mintPendingAmount").replace(
        "{amount}",
        formatDisplayedAmountText(total),
      )}
      onPress={() =>
        push(
          mints.length === 1 && onlyMint !== undefined
            ? { kind: "mint", id: onlyMint }
            : { kind: "mints" },
        )
      }
    />
  );
}

/** The on-chain transfers still running, each opening its screen. */
function PendingOnchainTransfers() {
  const { t } = useTranslation();
  const pending = unfinishedOnchainTransfers(useOnchainTransfers());
  if (pending.length === 0) return null;
  return (
    <Section grouped title={t("onchainTransfersInProgress")}>
      {pending.map((transfer) => (
        <OnchainTransferRow key={transfer.id} transfer={transfer} />
      ))}
    </Section>
  );
}

/** The wallet tab: the balance in the display unit, its history, the on-chain transfers in progress, receive, and send through the scanner. */
export function WalletHome() {
  const topupTarget = useTourTarget("wallet-topup");
  const sendTarget = useTourTarget("wallet-send");
  const { t } = useTranslation();
  const { push } = useNavigate();
  const scan = useAtomValue(scanCommandsAtom);
  const scanIsOpen = useAtomValue(scanIsOpenAtom);
  const waiting = useWaitingTokens();
  const blocked = useAtomValue(waitingQuoteMintsAtom);
  const review = useAtomSet(reviewTokenAtom);
  const { loaded } = useWalletInventory();
  const { cashuTotalBalance } = useWalletBalance();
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
          {blocked.length ? (
            <Button
              variant="secondary"
              icon="Bean"
              onPress={() => push({ kind: "mints" })}
            >
              {t("mintWaitingPayments")}
            </Button>
          ) : null}
          {waiting.length ? (
            <Button
              testID="wallet-review-token"
              size="sm"
              variant="secondary"
              icon="Bean"
              onPress={() => {
                const [only] = waiting;
                if (only && waiting.length === 1) review(only);
                else push({ kind: "mints" });
              }}
            >
              {t("mintReview")}
            </Button>
          ) : null}
          <WalletPendingReceives />
          <Button
            variant="ghost"
            size="sm"
            icon="History"
            testID="wallet-history-button"
            onPress={() => push({ kind: "walletHistory" })}
          >
            {t("walletHistory")}
          </Button>
        </Stack>
        <PendingOnchainTransfers />
      </Stack>
      <Row gap="$sm">
        <Button
          flex={1}
          icon="ArrowDownRight"
          minHeight="$controlLg"
          borderRadius="$pill"
          testID="wallet-receive"
          ref={topupTarget}
          onPress={() => push({ kind: "topup" })}
        >
          {t("walletReceive")}
        </Button>
        <Button
          flex={1}
          icon="ArrowUpRight"
          minHeight="$controlLg"
          borderRadius="$pill"
          testID="wallet-send"
          ref={sendTarget}
          // As in the Vite app, Send scans; the scanner offers typing the payment.
          onPress={() => scan?.read().openWalletScan()}
          disabled={scan === null || scanIsOpen}
        >
          {t("walletSend")}
        </Button>
      </Row>
    </Stack>
  );
}
