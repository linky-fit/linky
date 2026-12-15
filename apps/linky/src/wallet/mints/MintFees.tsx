import { getMintFeePpk } from "@linky-fit/linky-core/lib/mintInfoHelpers";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useLightningFeeProbe } from "@linky-fit/linky-core/react/wallet/useLightningFeeProbe";
import {
  useMintInfoByUrl,
  useMintRuntime,
  useRefreshMintInfo,
} from "@linky-fit/linky-core/react/wallet/useMintInfo";
import { formatDisplayAmountText } from "@linky-fit/linky-core/utils/displayAmounts";
import { formatTimeAgo } from "@linky-fit/linky-core/utils/formatting";
import { normalizeMintUrl } from "@linky-fit/linky-core/utils/mint";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { Card, IconButton, Row, Text } from "@linky-fit/ui";
import { useEffect } from "react";
import { useSingleFlight } from "../useSingleFlight";
import { useLinkshuCommands } from "../useLinkshuCommands";

// Rough proof count of a typical Cashu payment, used to express ppk in sats.
const TYPICAL_PAYMENT_PROOF_COUNT = 6;

const FEE_INFO_RETRY_SEC = 60;

// Fees are a few sats, which a fiat display unit would round to zero.
const formatSat = (amountSat: number, lang: string) =>
  formatDisplayAmountText(amountSat, {
    displayCurrency: "sat",
    fiatRates: null,
    lang,
  });

const formatCashuFee = (ppk: number, lang: string): string => {
  const sats = Math.ceil((ppk * TYPICAL_PAYMENT_PROOF_COUNT) / 1000);
  return sats === 0 ? formatSat(0, lang) : `~${formatSat(sats, lang)}`;
};

const formatPercent = (percent: number): string =>
  `~${percent.toFixed(1).replace(/\.0$/, "")} %`;

export function MintFees({ mint }: { readonly mint: string }) {
  const { lang, t } = useTranslation();
  const mintUrl = normalizeMintUrl(mint);
  const row = useMintInfoByUrl().get(mintUrl);
  const refreshMintInfo = useRefreshMintInfo();
  const ppk = getMintFeePpk(row?.feesJson);
  const checkedAtSec = row?.lastCheckedAtSec ?? 0;
  useEffect(() => {
    if (ppk !== null) return;
    if (nowSeconds() - checkedAtSec < FEE_INFO_RETRY_SEC) return;
    void refreshMintInfo(mintUrl);
  }, [checkedAtSec, mintUrl, ppk, refreshMintInfo]);
  const refresh = useSingleFlight(() => refreshMintInfo(mintUrl));
  const runtime = useMintRuntime()(mintUrl);
  const lastChecked = runtime?.lastCheckedAtSec ?? checkedAtSec;
  const lightningFee = useLightningFeeProbe(
    useLinkshuCommands()?.probeLightningFee ?? null,
    mintUrl,
  );
  const details: [string, string][] = [
    [
      t("mintFeeCashuPayments"),
      ppk !== null ? formatCashuFee(ppk, lang) : t("unknown"),
    ],
    [
      t("mintFeeLightningPayments"),
      lightningFee === "pending"
        ? "…"
        : lightningFee === "failed"
          ? t("unknown")
          : formatPercent(lightningFee.percent),
    ],
  ];
  if (runtime?.latencyMs != null)
    details.push([t("mintLatency"), `${runtime.latencyMs} ms`]);
  return (
    <Card testID="mint-fees" gap="$sm">
      <Row>
        <Text eyebrow role="heading" flex={1}>
          {t("mintFeesAndStatus")}
        </Text>
        <IconButton
          icon="RefreshCcw"
          size="sm"
          accessibilityLabel={t("mintRefresh")}
          tooltip={t("mintRefresh")}
          loading={refresh.busy}
          onPress={() => void refresh.run()}
        />
      </Row>
      {details.map(([label, value]) => (
        <Row key={label}>
          <Text
            variant="label"
            fontWeight="$regular"
            color="$colorMuted"
            flex={1}
          >
            {label}
          </Text>
          <Text variant="label">{value}</Text>
        </Row>
      ))}
      {lastChecked > 0 && (
        <Text variant="caption" color="$colorMuted">
          {t("mintLastChecked")} · {formatTimeAgo(lastChecked, lang)}
        </Text>
      )}
    </Card>
  );
}
