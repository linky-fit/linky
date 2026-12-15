import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { reviewTokenAtom } from "@linky-fit/linky-core/state/wallet/mintTrust";
import { useWaitingTokens } from "@linky-fit/linky-core/react/wallet/useMintTrust";
import {
  Button,
  Section,
  ListRow,
  LoadingState,
  Progress,
  Row,
  Stack,
  Text,
} from "@linky-fit/ui";
import { AppScreen } from "../../navigation/AppScreen";
import { useNavigate } from "../../navigation/navigate";

import { topupInvoiceRequestAtom } from "../topupInvoiceRequest";
import { MintPendingPill, MintRow } from "./MintParts";
import { holdingOf, useListedMints } from "./useKnownMints";

const ROUTE = { kind: "mints" } as const;

/** The mints the wallet lists, the default one with its fees, and adding another. */
export function MintsScreen() {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const invoiceRequest = useAtomValue(topupInvoiceRequestAtom);
  const waiting = useWaitingTokens();
  const review = useAtomSet(reviewTokenAtom);
  const { holdings, blocked, mints, selectedMint, trusted } = useListedMints();

  const renderMint = (mint: string, listedBalance: number) => {
    const { balance, pending } = holdingOf(holdings, mint);
    const amountText = formatDisplayedAmountText(balance);
    const isSelected = mint === selectedMint;
    return (
      <Stack key={mint} testID="mint-choice" gap="$sm" paddingBottom="$sm">
        <MintRow
          mint={mint}
          selected={isSelected}
          onPress={() => push({ kind: "mint", id: mint })}
        />
        {balance > 0 || pending > 0 ? (
          <Stack testID="mint-holding" gap="$sm">
            <Row flexWrap="wrap" gap="$md">
              {balance > 0 ? (
                <Text variant="caption" color="$colorMuted">
                  {amountText}
                </Text>
              ) : null}
              {pending > 0 ? (
                <MintPendingPill amount={pending} size="sm" />
              ) : null}
            </Row>
            {/* A share of the whole only means something when other mints hold the rest. */}
            {balance > 0 && balance < listedBalance ? (
              <Progress
                value={balance}
                max={listedBalance}
                accessibilityLabel={amountText}
              />
            ) : null}
          </Stack>
        ) : null}
        {isSelected ? (
          <Text variant="caption" color="$colorMuted">
            {t("defaultMintBadge")}
          </Text>
        ) : null}
      </Stack>
    );
  };

  const body = () => {
    if (mints === null) return <LoadingState label={t("loading")} />;
    const listedBalance = mints.reduce(
      (sum, mint) => sum + holdingOf(holdings, mint).balance,
      0,
    );
    const others = mints.filter(
      (mint) => !trusted.includes(mint) && !blocked.includes(mint),
    );
    const funded = others.filter((mint) => holdings.has(mint));
    const suggestions = others.filter((mint) => !holdings.has(mint));
    return (
      <Stack gap="$lg">
        {waiting.length ? (
          <Section title={t("mintWaiting")}>
            {waiting.map((item, index) => (
              <ListRow
                key={index}
                icon="Bean"
                testID="mint-review-token"
                title={item.mint}
                value={
                  item.unit === "sat"
                    ? formatDisplayedAmountText(item.amount)
                    : item.amount + " " + item.unit
                }
                chevron
                onPress={() => review(item)}
              />
            ))}
          </Section>
        ) : null}
        {blocked.length ? (
          <Section title={t("mintWaitingPayments")}>
            {blocked.map((mint) => renderMint(mint, listedBalance))}
          </Section>
        ) : null}
        <Section title={t("mintTrusted")}>
          {!selectedMint ? (
            <Text color="$colorMuted">{t("mintChooseDefault")}</Text>
          ) : null}
          {trusted.map((mint) => renderMint(mint, listedBalance))}
        </Section>
        <Button
          testID="mint-explore"
          variant="secondary"
          onPress={() => push({ kind: "mintNew" })}
        >
          {t("mintAddExplore")}
        </Button>
        {funded.length ? (
          <Section title={t("mintOther")}>
            {funded.map((mint) => renderMint(mint, listedBalance))}
          </Section>
        ) : null}
        {suggestions.length ? (
          <Section title={t("mintSuggestions")}>
            {suggestions.map((mint) => renderMint(mint, listedBalance))}
          </Section>
        ) : null}
      </Stack>
    );
  };

  return (
    <AppScreen
      route={ROUTE}
      up={invoiceRequest === null ? undefined : { kind: "topupInvoice" }}
    >
      {body()}
    </AppScreen>
  );
}
