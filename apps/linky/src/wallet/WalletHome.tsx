import { useAtomValue } from "@linky-fit/linkstr-react";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  useWalletBalance,
  useWalletInventory,
} from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { normalizeMintUrl } from "@linky-fit/linky-core/utils/mint";
import { Button, Icon, LoadingState, Pill, Row, Stack } from "@linky-fit/ui";
import { useNavigate } from "../navigation/navigate";
import { DisplayAmount } from "./DisplayAmount";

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

/** The wallet tab: the balance in the display unit, its history, and receive and send. */
export function WalletHome() {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const { config } = useAtomValue(platformAtom);
  const { loaded } = useWalletInventory();
  const { cashuTotalBalance } = useWalletBalance(config.mainMintUrl);
  return (
    <Stack flexGrow={1} gap="$xxl" justifyContent="space-between">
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
      <Row gap="$sm">
        <Button
          flex={1}
          icon="ArrowDownRight"
          minHeight="$controlLg"
          borderRadius="$pill"
          testID="wallet-receive"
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
          onPress={() => push({ kind: "manualPay" })}
        >
          {t("walletSend")}
        </Button>
      </Row>
    </Stack>
  );
}
