import { getMintFeePpk } from "@linky-fit/linky-core/lib/mintInfoHelpers";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useLightningFeeProbe } from "@linky-fit/linky-core/react/wallet/useLightningFeeProbe";
import {
  useMintInfoByUrl,
  useRefreshMintInfo,
} from "@linky-fit/linky-core/react/wallet/useMintInfo";
import { formatDisplayAmountText } from "@linky-fit/linky-core/utils/displayAmounts";
import { normalizeMintUrl } from "@linky-fit/linky-core/utils/mint";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { ListRow, Stack } from "@linky-fit/ui";
import { useEffect } from "react";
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

/** Fetches the mint's info once its keyset fee is unknown, at most once a minute. */
const useKeysetFeePpk = (mintUrl: string): number | null => {
  const row = useMintInfoByUrl().get(mintUrl);
  const refreshMintInfo = useRefreshMintInfo();
  const ppk = getMintFeePpk(row?.feesJson);
  const checkedAtSec = row?.lastCheckedAtSec ?? 0;
  useEffect(() => {
    if (ppk !== null) return;
    if (nowSeconds() - checkedAtSec < FEE_INFO_RETRY_SEC) return;
    void refreshMintInfo(mintUrl);
  }, [checkedAtSec, mintUrl, ppk, refreshMintInfo]);
  return ppk;
};

/** What paying through the mint costs: its keyset fee, free topups and its Lightning fee as probed. */
export function MintFees({ mint }: { readonly mint: string }) {
  const { lang, t } = useTranslation();
  const mintUrl = normalizeMintUrl(mint);
  const ppk = useKeysetFeePpk(mintUrl);
  const lightningFee = useLightningFeeProbe(
    useLinkshuCommands()?.probeLightningFee ?? null,
    mintUrl,
  );
  return (
    <Stack testID="mint-fees" gap="$xs">
      <ListRow
        title={t("mintFeeCashuPayments")}
        value={ppk !== null ? formatCashuFee(ppk, lang) : t("unknown")}
      />
      <ListRow title={t("mintFeeLightningTopup")} value={formatSat(0, lang)} />
      <ListRow
        title={t("mintFeeLightningPayments")}
        value={
          lightningFee === "pending"
            ? "…"
            : lightningFee === "failed"
              ? t("unknown")
              : formatPercent(lightningFee.percent)
        }
      />
    </Stack>
  );
}
