import { useState } from "react";
import { useMintDiscovery } from "@linky-fit/linky-core/react/wallet/useMintDiscovery";
import { ToggleRow } from "../../settings/ToggleRow";
import { useSyncedValue } from "../../settings/useSyncedValue";
import { MintPreview } from "./MintNewScreen";
import { MintSignals } from "./MintRatings";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { DismissedPayments, UntrustedPayments } from "./UntrustedPayments";
import { useMintSharing } from "@linky-fit/linky-core/react/wallet/useMintTrust";
import {
  ListRow,
  Section,
  LoadingState,
  Sheet,
  Row,
  Stack,
  Text,
} from "@linky-fit/ui";
import { AppScreen } from "../../navigation/AppScreen";
import { useNavigate } from "../../navigation/navigate";

import { topupInvoiceRequestAtom } from "../topupInvoiceRequest";
import {
  MintBadge,
  MintIcon,
  MintPendingPill,
  PublishedMintIcon,
} from "./MintParts";
import {
  formatMintLabel,
  isTestMintUrl,
} from "@linky-fit/linky-core/utils/mint";
import { untrustedReceiptsAtom } from "@linky-fit/linky-core/state/wallet/untrustedReceipts";
import { holdingOf, useMintSections } from "./useKnownMints";

const ROUTE = { kind: "mints" } as const;

export function MintsScreen() {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const invoiceRequest = useAtomValue(topupInvoiceRequestAtom);
  const { ranked } = useMintDiscovery();
  const { sharing, setSharing } = useMintSharing();
  const [share, changeSharing] = useSyncedValue(sharing, setSharing);
  const [limit, setLimit] = useState(3);
  const [preview, setPreview] = useState<string | null>(null);
  const contacts = ranked
    .filter((row) => row.contacts.length)
    .map((row) => row.mint);
  const {
    holdings,
    rules,
    blocked,
    mints,
    selectedMint,
    trusted,
    automatic,
    pending,
    suggestions,
  } = useMintSections(contacts);

  const { change } = useAtomValue(untrustedReceiptsAtom);
  const remaining = [...change.keys()].filter(
    (mint) =>
      !automatic.includes(mint) &&
      !blocked.includes(mint) &&
      !pending.includes(mint),
  );
  const signals = new Map(ranked.map((row) => [row.mint, row]));
  const renderMint = (mint: string) => {
    const { balance, pending } = holdingOf(holdings, mint);
    const signal = signals.get(mint);
    const shownBalance = trusted.includes(mint)
      ? balance
      : (change.get(mint) ?? 0);
    const isDefault = mint === selectedMint;
    const test = isTestMintUrl(mint);
    const rule = rules?.find((r) => r.source === mint);
    const target = rule && (selectedMint ?? rule.target);
    const suggested = !mints?.includes(mint);
    const badges = isDefault || test || pending > 0;
    return (
      <Stack key={mint} testID="mint-choice" gap="$none">
        <ListRow
          leading={
            suggested ? (
              <PublishedMintIcon mint={mint} />
            ) : (
              <MintIcon mint={mint} size="md" />
            )
          }
          title={
            <Text $platform-web={{ wordBreak: "break-word" }}>
              {formatMintLabel(mint)}
            </Text>
          }
          description={
            badges || target || signal?.contacts.length ? (
              <Stack gap="$xs">
                {badges && (
                  <Row gap="$xs" flexWrap="wrap">
                    {isDefault && <MintBadge kind="default" />}
                    {test && <MintBadge kind="test" />}
                    {pending > 0 && (
                      <MintPendingPill amount={pending} size="sm" />
                    )}
                  </Row>
                )}
                {target && (
                  <Text
                    variant="caption"
                    color="$colorMuted"
                    $platform-web={{ wordBreak: "break-word" }}
                  >
                    → {formatMintLabel(target)}
                  </Text>
                )}
                <MintSignals row={signal} />
              </Stack>
            ) : undefined
          }
          trailing={
            shownBalance > 0 ? (
              <Text variant="label" testID="mint-holding" flexShrink={1}>
                {formatDisplayedAmountText(shownBalance)}
              </Text>
            ) : undefined
          }
          onPress={() =>
            suggested ? setPreview(mint) : push({ kind: "mint", id: mint })
          }
        />
      </Stack>
    );
  };

  const body = () => {
    if (mints === null) return <LoadingState label={t("loading")} />;
    return (
      <Stack gap="$lg">
        <UntrustedPayments />
        {blocked.length > 0 && (
          <Section grouped title={t("mintWaitingPayments")}>
            {blocked.map(renderMint)}
          </Section>
        )}
        {pending.length > 0 && (
          <Section grouped title={t("mintPendingTitle")}>
            {pending.map(renderMint)}
          </Section>
        )}
        {trusted.length > 0 && (
          <Section grouped title={t("mintTrusted")}>
            {!selectedMint && (
              <Text variant="caption" paddingTop="$md" color="$colorMuted">
                {t("mintChooseDefault")}
              </Text>
            )}
            {trusted.map(renderMint)}
          </Section>
        )}
        {remaining.length > 0 && (
          <Section grouped title={t("mintSwapChange")}>
            {remaining.map(renderMint)}
          </Section>
        )}
        {automatic.length > 0 && (
          <Section grouped title={t("mintSwapRules")}>
            {automatic.map(renderMint)}
          </Section>
        )}
        <Section
          grouped
          title={suggestions.length ? t("mintSuggestions") : undefined}
        >
          {suggestions.slice(0, limit).map(renderMint)}
          {suggestions.length > limit && (
            <ListRow
              title={t("loadMore")}
              icon="ChevronDown"
              chevron={false}
              onPress={() => setLimit(limit + 10)}
            />
          )}
          <ListRow
            icon="Plus"
            iconTone="accent"
            title={t("mintAddExplore")}
            testID="mint-explore"
            onPress={() => push({ kind: "mintNew" })}
          />
        </Section>
        <Section grouped>
          <ToggleRow
            icon="Share2"
            title={t("mintShare")}
            testID="mint-share"
            value={share}
            onValueChange={changeSharing}
          />
        </Section>
        <DismissedPayments />
        {preview && (
          <Sheet
            open
            title={t("mintAdd")}
            onOpenChange={(open) => {
              if (!open) setPreview(null);
            }}
          >
            <MintPreview
              initial={preview}
              onTrusted={(id) => {
                setPreview(null);
                push({ kind: "mint", id });
              }}
            />
          </Sheet>
        )}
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
