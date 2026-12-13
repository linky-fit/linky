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
import { useAllowTestMints } from "@linky-fit/linky-core/react/wallet/useAllowTestMints";
import { useApplyDefaultMint } from "@linky-fit/linky-core/react/wallet/useApplyDefaultMint";
import {
  useIsMintDeleted,
  useMintInfoByUrl,
  useMintRuntime,
  useRefreshMintInfo,
} from "@linky-fit/linky-core/react/wallet/useMintInfo";
import { useWalletOps } from "@linky-fit/linky-core/react/wallet/useWalletOps";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { formatTimeAgo } from "@linky-fit/linky-core/utils/formatting";
import {
  formatMintLabel,
  isHiddenTestMint,
  mintKindBadge,
  normalizeMintUrl,
} from "@linky-fit/linky-core/utils/mint";
import {
  Button,
  Divider,
  ListRow,
  LoadingState,
  Row,
  Section,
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

/** Other mints funds can move to: the default first, then funded mints and presets. */
const moveTargets = (
  sourceMint: string,
  defaultMint: string,
  fundedMints: ReadonlyArray<string>,
  presetMints: ReadonlyArray<string>,
  allowTestMints: boolean,
): string[] =>
  [defaultMint, ...fundedMints, ...presetMints]
    .map(normalizeMintUrl)
    .filter(
      (mint, index, all) =>
        all.indexOf(mint) === index &&
        mint !== sourceMint &&
        !isHiddenTestMint(mint, allowTestMints),
    );

function MintDetail({ mint }: { readonly mint: string }) {
  const { lang, t } = useTranslation();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { config } = useAtomValue(platformAtom);
  const { allowTestMints } = useAllowTestMints();
  const applyDefaultMint = useApplyDefaultMint(config.npubCash.serverUrl);
  const { walletOpRunning } = useWalletOps();
  const { holdings, presets, selectedMint } = useListedMints();
  const row = useMintInfoByUrl().get(mint) ?? null;
  const runtime = useMintRuntime()(mint);
  const refreshMintInfo = useRefreshMintInfo();
  const [moveOpen, setMoveOpen] = useState(false);
  const setDefault = useSingleFlight(async () => {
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
    if (isDefault || removed || accepted === undefined) return;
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
  const fundedMints = [...holdings]
    .filter(([, holding]) => holding.balance > 0)
    .map(([funded]) => funded);
  const lastCheckedAtSec = runtime?.lastCheckedAtSec ?? 0;
  const latencyMs = runtime?.latencyMs ?? null;

  return (
    <Stack gap="$lg">
      <Stack gap="$md">
        <Row gap="$sm" paddingBottom="$sm">
          <MintIcon mint={mint} size="sm" />
          <Text
            variant="title"
            testID="mint-detail-name"
            numberOfLines={1}
            flexShrink={1}
          >
            {formatMintLabel(mint)}
          </Text>
          <Row testID="mint-detail-badges" gap="$sm">
            {isDefault ? <MintBadge kind="default" /> : null}
            {kindBadge !== null ? <MintBadge kind={kindBadge} /> : null}
          </Row>
        </Row>
        {isDefault ? null : (
          <Button
            variant="secondary"
            testID="mint-set-default"
            loading={setDefault.busy}
            disabled={walletOpRunning || setDefault.busy}
            onPress={() => void setDefault.run()}
          >
            {t("mintSetAsDefault")}
          </Button>
        )}
      </Stack>

      <Divider />

      <Section title={t("mintFundsTitle")}>
        <ListRow
          icon="Wallet"
          title={t("mintBalance")}
          value={formatDisplayedAmountText(balance)}
          testID="mint-balance"
        />
        <ToggleRow
          icon="Bean"
          title={t("mintAcceptRequests")}
          value={
            accepted === undefined
              ? undefined
              : isDefault || (!removed && acceptsMint)
          }
          disabled={isDefault || removed}
          onValueChange={(enabled) => void setAccepted(enabled)}
          testID="mint-accept-requests"
        />
        {balance > 0 ? (
          <Button
            variant="secondary"
            icon="ArrowRight"
            testID="mint-move-open"
            disabled={walletOpRunning}
            onPress={() => setMoveOpen(true)}
          >
            {t("mintMoveTitle")}
          </Button>
        ) : null}
      </Section>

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
            targets={moveTargets(
              mint,
              selectedMint,
              fundedMints,
              presets,
              allowTestMints,
            )}
          />
        </Sheet>
      ) : null}

      <Divider />

      <Section title={t("mintFees")}>
        <MintFees mint={mint} />
      </Section>

      {row !== null ? (
        <>
          <Divider />
          <Section title={t("mintInfoTitle")}>
            <Stack gap="$lg">
              <ListRow
                icon="Gauge"
                title={t("mintLatency")}
                value={latencyMs !== null ? `${latencyMs} ms` : t("unknown")}
              />
              <Button
                variant="secondary"
                size="sm"
                alignSelf="flex-start"
                onPress={() => void refreshMintInfo(mint)}
              >
                {t("mintRefresh")}
              </Button>
              {lastCheckedAtSec ? (
                <Text variant="caption" color="$colorMuted">
                  {`${t("mintLastChecked")}: ${formatTimeAgo(lastCheckedAtSec, lang)}`}
                </Text>
              ) : null}
            </Stack>
          </Section>
        </>
      ) : null}
      <Divider />
      <MintActions mint={mint} isDefault={isDefault} hasPending={pending > 0} />
    </Stack>
  );
}
