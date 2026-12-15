import { useState } from "react";
import { useMintDiscovery } from "@linky-fit/linky-core/react/wallet/useMintDiscovery";
import { ToggleRow } from "../../settings/ToggleRow";
import { useSyncedValue } from "../../settings/useSyncedValue";
import { MintPicker } from "./MintNewScreen";
import { MintDiscovery, MintSignals } from "./MintRatings";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { reviewTokenAtom } from "@linky-fit/linky-core/state/wallet/mintTrust";
import {
  useMintSharing,
  useWaitingTokens,
} from "@linky-fit/linky-core/react/wallet/useMintTrust";
import {
  Button,
  Section,
  ListRow,
  LoadingState,
  Sheet,
  Row,
  Stack,
  Text,
} from "@linky-fit/ui";
import { AppScreen } from "../../navigation/AppScreen";
import { useNavigate } from "../../navigation/navigate";

import { topupInvoiceRequestAtom } from "../topupInvoiceRequest";
import { MintIdentity, MintPendingPill, MintRow } from "./MintParts";
import { holdingOf, useListedMints } from "./useKnownMints";

const ROUTE = { kind: "mints" } as const;

/** The mints the wallet lists, the default one with its fees, and adding another. */
export function MintsScreen() {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const invoiceRequest = useAtomValue(topupInvoiceRequestAtom);
  const { ranked } = useMintDiscovery();
  const { sharing, setSharing } = useMintSharing();
  const [share, changeSharing] = useSyncedValue(sharing, setSharing);
  const [preview, setPreview] = useState<string | null>(null);
  const waiting = useWaitingTokens();
  const review = useAtomSet(reviewTokenAtom);
  const { holdings, blocked, mints, selectedMint, trusted } = useListedMints();

  const signals = new Map(ranked.map((row) => [row.mint, row]));
  const renderMint = (mint: string) => {
    const { balance, pending } = holdingOf(holdings, mint);
    const amountText = formatDisplayedAmountText(balance);
    const isSelected = mint === selectedMint;
    return (
      <Stack key={mint} testID="mint-choice" gap="$sm" paddingBottom="$sm">
        <MintRow
          mint={mint}
          selected={isSelected}
          description={<MintSignals row={signals.get(mint)} />}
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
    const others = mints.filter(
      (mint) => !trusted.includes(mint) && !blocked.includes(mint),
    );
    const funded = others.filter((mint) => holdings.has(mint));
    const suggestions = others.filter(
      (mint) => !holdings.has(mint) && !signals.get(mint)?.contacts.length,
    );
    return (
      <Stack gap="$lg">
        {waiting.length ? (
          <Section title={t("mintWaiting")}>
            <Text variant="caption" color="$colorMuted">
              {t("mintNotInBalance")}
            </Text>
            {waiting.map((item, index) => (
              <ListRow
                key={index}
                testID="mint-review-token"
                description={<MintIdentity mint={item.mint} />}
                title={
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
            {blocked.map((mint) => renderMint(mint))}
          </Section>
        ) : null}
        {trusted.length > 0 && (
          <Section title={t("mintTrusted")}>
            {!selectedMint ? (
              <Text color="$colorMuted">{t("mintChooseDefault")}</Text>
            ) : null}
            {trusted.map(renderMint)}
          </Section>
        )}
        <MintDiscovery
          contactsOnly
          query=""
          preview={null}
          exclude={[...trusted, ...blocked, ...funded]}
          onChoose={setPreview}
        />
        {preview && (
          <Sheet
            open
            title={t("mintAdd")}
            onOpenChange={(open) => {
              if (!open) setPreview(null);
            }}
          >
            <MintPicker
              initial={preview}
              onTrusted={(id) => {
                setPreview(null);
                push({ kind: "mint", id });
              }}
            />
          </Sheet>
        )}
        <Button
          testID="mint-explore"
          variant="secondary"
          onPress={() => push({ kind: "mintNew" })}
        >
          {t("mintAddExplore")}
        </Button>
        {funded.length ? (
          <Section title={t("mintOther")}>
            {funded.map((mint) => renderMint(mint))}
          </Section>
        ) : null}
        <ToggleRow
          icon="Share2"
          title={t("mintShare")}
          testID="mint-share"
          value={share}
          onValueChange={changeSharing}
        />
        {suggestions.length ? (
          <Section title={t("mintSuggestions")}>
            {suggestions.map((mint) => renderMint(mint))}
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
