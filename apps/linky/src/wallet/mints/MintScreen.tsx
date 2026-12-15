import { getMintInfoName } from "@linky-fit/linky-core/lib/mintInfoHelpers";
import { MintRatings } from "./MintRatings";
import { MintInformation } from "./MintInformation";
import { ToggleRow } from "../../settings/ToggleRow";
import { runWrite } from "@linky-fit/linky-core/lib/storeWrite";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import {
  useLoadedSetting,
  useSettingsRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useSetStatus } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  useMintTrust,
  useMintSwapRules,
} from "@linky-fit/linky-core/react/wallet/useMintTrust";
import { useApplyDefaultMint } from "@linky-fit/linky-core/react/wallet/useApplyDefaultMint";
import {
  useIsMintDeleted,
  useMintInfoByUrl,
} from "@linky-fit/linky-core/react/wallet/useMintInfo";
import { useWalletOps } from "@linky-fit/linky-core/react/wallet/useWalletOps";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  formatMintLabel,
  mintKindBadge,
} from "@linky-fit/linky-core/utils/mint";
import {
  Button,
  Card,
  LoadingState,
  Row,
  Sheet,
  Stack,
  Text,
} from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { useState } from "react";
import { AppScreen } from "../../navigation/AppScreen";
import { useRoute, useRouteItem } from "../../navigation/navigate";
import { routePath, upOf } from "../../navigation/routes";
import { useSingleFlight } from "../useSingleFlight";
import { MintActions } from "./MintActions";
import { MintDeferredReceives } from "./MintDeferredReceives";
import { MintFees } from "./MintFees";
import { MintMoveFunds } from "./MintMoveFunds";
import { MintBadge, MintIcon } from "./MintParts";
import { holdingOf, useListedMints, useOpenableMints } from "./useKnownMints";

const urlOf = (mint: string) => mint;

/** One mint: whether it is the default, its balance and a move out of it, waiting tokens, fees and info. */
export function MintScreen() {
  const { t } = useTranslation();
  const route = useRoute("mint");
  const mint = useRouteItem("mint", "id", useOpenableMints(), urlOf);
  if (route === null || mint._tag === "NotFound")
    return (
      <Redirect href={routePath((route && upOf(route)) ?? { kind: "mints" })} />
    );
  return (
    <AppScreen route={route}>
      {mint._tag === "Loading" ? (
        <LoadingState label={t("loading")} />
      ) : (
        <MintDetail key={mint.value} mint={mint.value} />
      )}
    </AppScreen>
  );
}

function MintDetail({ mint }: { readonly mint: string }) {
  const { t } = useTranslation();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { config } = useAtomValue(platformAtom);
  const { trusted, setTrusted } = useMintTrust();
  const isTrusted = trusted.includes(mint);
  const trust = useSingleFlight(async () => {
    await setTrusted(mint, !isTrusted);
  });
  const applyDefaultMint = useApplyDefaultMint(config.npubCash.serverUrl);
  const { walletOpRunning } = useWalletOps();
  const { holdings, selectedMint } = useListedMints();
  const { rules, setRule } = useMintSwapRules();
  const rule = rules?.find((r) => r.source === mint);
  const target =
    selectedMint ?? rule?.target ?? (trusted.length === 1 ? trusted[0] : null);
  const toggleSwap = useSingleFlight(async (enabled: boolean) => {
    await setRule(
      mint,
      enabled,
      selectedMint ? undefined : (target ?? undefined),
    );
  });
  const row = useMintInfoByUrl().get(mint) ?? null;
  const [moveOpen, setMoveOpen] = useState(false);
  const setDefault = useSingleFlight(async () => {
    if (selectedMint && !(await setTrusted(selectedMint, true))) return;
    await applyDefaultMint(mint);
  });

  const { balance, pending } = holdingOf(holdings, mint);
  const isDefault = mint === selectedMint;
  const setStatus = useSetStatus();
  const removed = useIsMintDeleted()(mint);
  const settings = useSettingsRepository();
  const accepted = useLoadedSetting("acceptedMints");
  const acceptsMint = accepted?.includes(mint) ?? false;
  const setAccepted = async (enabled: boolean) => {
    if (isDefault || removed || !isTrusted || accepted === undefined) return;
    if (!enabled && !(await setTrusted(mint, true))) return;
    const others = (accepted ?? []).filter((url) => url !== mint);
    const result = await runWrite(
      settings.set("acceptedMints", enabled ? [...others, mint] : others),
    );
    reportAppLog({
      tag: "settings.acceptedMints",
      summary: "Change accepted payment request mints",
      payload: { mint, enabled, ok: result.ok },
    });
    if (!result.ok) setStatus(t("errorPrefix") + " " + result.error);
  };
  const kindBadge = mintKindBadge(mint);
  const showBalance = isTrusted || balance > 0;
  const showSwap = !isTrusted && !!(rule || target);
  const canAccept = isTrusted && !isDefault && !removed;

  return (
    <Stack gap="$lg">
      <Stack gap="$md">
        <Row gap="$sm" paddingBottom="$sm">
          <MintIcon mint={mint} size="md" />
          <Text
            variant="title"
            testID="mint-detail-name"
            flexShrink={1}
            $platform-web={{ wordBreak: "break-word" }}
          >
            {getMintInfoName(row?.infoJson) ?? formatMintLabel(mint)}
          </Text>
          <Row testID="mint-detail-badges" gap="$sm">
            {isDefault ? <MintBadge kind="default" /> : null}
            {kindBadge !== null ? <MintBadge kind={kindBadge} /> : null}
          </Row>
        </Row>
        <Text
          variant="caption"
          color="$colorMuted"
          $platform-web={{ wordBreak: "break-word" }}
        >
          {mint}
        </Text>
        <MintRatings mint={mint} />
        <MintInformation mint={mint} />
        {isDefault ? null : (
          <>
            <Text color="$colorMuted">{t("mintTrustInfo")}</Text>
            <Button
              testID="mint-trust"
              variant={isTrusted ? "ghost" : "primary"}
              loading={trust.busy}
              disabled={walletOpRunning || trust.busy || setDefault.busy}
              onPress={() => void trust.run()}
            >
              {t(isTrusted ? "mintUntrust" : "mintTrust")}
            </Button>
          </>
        )}
        {!isTrusted || isDefault ? null : (
          <Button
            variant="secondary"
            testID="mint-set-default"
            loading={setDefault.busy}
            disabled={walletOpRunning || setDefault.busy || trust.busy}
            onPress={() => void setDefault.run()}
          >
            {t("mintSetAsDefault")}
          </Button>
        )}
      </Stack>

      {(showBalance || showSwap) && (
        <Card gap="$sm">
          {showBalance && (
            <Row flexWrap="wrap" justifyContent="space-between">
              <Stack gap="$xxs" testID="mint-balance" flexShrink={1}>
                <Text variant="caption" color="$colorMuted">
                  {t("mintBalance")}
                </Text>
                <Text variant="heading">
                  {formatDisplayedAmountText(balance)}
                </Text>
              </Stack>
              {balance > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  icon="ArrowRight"
                  testID="mint-move-open"
                  disabled={walletOpRunning}
                  onPress={() => setMoveOpen(true)}
                >
                  {t("mintMoveTitle")}
                </Button>
              )}
            </Row>
          )}
          {showSwap && (
            <ToggleRow
              title={t("mintSwapNew")}
              {...(target ? { description: formatMintLabel(target) } : {})}
              value={rules ? !!rule : undefined}
              disabled={walletOpRunning || toggleSwap.busy}
              onValueChange={(enabled) => void toggleSwap.run(enabled)}
              testID="mint-auto-swap"
            />
          )}
          {canAccept && (
            <ToggleRow
              title={t("mintAcceptRequests")}
              value={accepted === undefined ? undefined : acceptsMint}
              onValueChange={(enabled) => void setAccepted(enabled)}
              testID="mint-accept-requests"
            />
          )}
        </Card>
      )}

      <MintDeferredReceives mint={mint} />

      {balance > 0 ? (
        <Sheet
          open={moveOpen}
          onOpenChange={setMoveOpen}
          title={t("mintMoveTitle")}
        >
          <MintMoveFunds
            available={balance}
            busy={walletOpRunning}
            onMoved={() => setMoveOpen(false)}
            sourceMint={mint}
            targets={trusted.filter((url) => url !== mint)}
          />
        </Sheet>
      ) : null}

      <MintFees mint={mint} />
      <MintActions mint={mint} isDefault={isDefault} hasPending={pending > 0} />
    </Stack>
  );
}
