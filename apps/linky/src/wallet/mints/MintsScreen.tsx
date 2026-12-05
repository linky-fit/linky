import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { isTestMintUrl } from "@linky-fit/linky-core/utils/mint";
import {
  Divider,
  FloatingActionButton,
  floatingActionButtonClearance,
  LoadingState,
  Progress,
  Row,
  Screen,
  ScrollView,
  Stack,
  Text,
} from "@linky-fit/ui";
import { AppScreen } from "../../navigation/AppScreen";
import { useNavigate } from "../../navigation/navigate";
import { MintFees } from "./MintFees";
import { MintPendingPill, MintRow } from "./MintParts";
import { holdingOf, useListedMints } from "./useKnownMints";

const ROUTE = { kind: "mints" } as const;

/** The mints the wallet lists, the default one with its fees, and adding another. */
export function MintsScreen() {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { holdings, mints, selectedMint } = useListedMints();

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
        {isSelected ? <MintFees mint={mint} /> : null}
      </Stack>
    );
  };

  const body = () => {
    if (mints === null) return <LoadingState label={t("loading")} />;
    const listedBalance = mints.reduce(
      (sum, mint) => sum + holdingOf(holdings, mint).balance,
      0,
    );
    const standard = mints.filter((mint) => !isTestMintUrl(mint));
    const test = mints.filter(isTestMintUrl);
    return (
      <Stack gap="$sm" paddingBottom={floatingActionButtonClearance}>
        {standard.map((mint) => renderMint(mint, listedBalance))}
        {test.length > 0 ? (
          <Stack testID="mint-test-group" gap="$sm">
            {standard.length > 0 ? <Divider /> : null}
            {test.map((mint) => renderMint(mint, listedBalance))}
          </Stack>
        ) : null}
      </Stack>
    );
  };

  return (
    <AppScreen route={ROUTE} fill>
      <Stack flex={1}>
        <ScrollView flex={1}>
          <Screen>{body()}</Screen>
        </ScrollView>
        <FloatingActionButton
          icon="Plus"
          label={t("mintAdd")}
          testID="mint-add"
          onPress={() => push({ kind: "mintNew" })}
        />
      </Stack>
    </AppScreen>
  );
}
