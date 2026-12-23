import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  ONCHAIN_TRANSFER_HISTORY_TITLE_KEYS,
  ONCHAIN_TRANSFER_PHASE_LABEL_KEYS,
  ONCHAIN_TRANSFER_PHASE_TONES,
  onchainTransferHistoryAmount,
} from "@linky-fit/linky-core/lib/onchainTransferLabels";
import {
  isFinishedOnchainTransferPhase,
  type OnchainTransferView,
} from "@linky-fit/linky-core/lib/onchainTransfers";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useOnchainConfig } from "@linky-fit/linky-core/react/wallet/useOnchainTransferCommands";
import { useOnchainTransfersShown } from "@linky-fit/linky-core/react/wallet/useOnchainTransfers";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  formatClockTime,
  formatTimeAgo,
} from "@linky-fit/linky-core/utils/formatting";
import {
  isClientVersionSupported,
  type OnchainConfig,
} from "@linky-fit/onchain-transfer";
import {
  Avatar,
  Button,
  EmptyState,
  ListRow,
  LoadingState,
  Notice,
  opacity,
  Pill,
  Row,
  Stack,
  Text,
} from "@linky-fit/ui";
import type { ReactNode } from "react";
import { Platform } from "react-native";
import {
  openTab,
  useNavigate,
  useTabsAtBottom,
} from "../../navigation/navigate";
import { PaymentLabelText } from "../PaymentLabel";
import { useOnchainCommands } from "./useOnchainCommands";

export function OnchainTransferPhasePill({
  transfer,
}: {
  readonly transfer: Pick<OnchainTransferView, "phase">;
}) {
  const { t } = useTranslation();
  return (
    <Pill
      size="sm"
      label={t(ONCHAIN_TRANSFER_PHASE_LABEL_KEYS[transfer.phase])}
      tone={ONCHAIN_TRANSFER_PHASE_TONES[transfer.phase]}
      testID="onchain-transfer-phase"
    />
  );
}

/** A transfer in the payment history; only a completed one reads and looks like money that moved. */
export function OnchainTransferRow({
  transfer,
}: {
  readonly transfer: OnchainTransferView;
}) {
  const { lang, t } = useTranslation();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { push } = useNavigate();
  const { direction, phase } = transfer;
  const title = t(ONCHAIN_TRANSFER_HISTORY_TITLE_KEYS[direction]);
  const amount = onchainTransferHistoryAmount(transfer);
  const finished = isFinishedOnchainTransferPhase(phase);
  const noMoneyMoved =
    amount === null && (phase === "denied" || phase === "cancelled");
  return (
    <Stack
      testID="onchain-transfer-row"
      opacity={finished && phase !== "completed" ? opacity.disabled : 1}
    >
      <ListRow
        leading={<Avatar name={title} icon="Bitcoin" />}
        title={title}
        description={
          <Stack gap="$xxs">
            <PaymentLabelText label={transfer.label} />
            <Row gap="$sm" flexWrap="wrap" alignItems="center">
              <Text variant="caption" color="$colorMuted">
                {/* A finished transfer sits under its day's heading; an unfinished one is listed apart. */}
                {finished
                  ? formatClockTime(transfer.createdAtSec, lang)
                  : formatTimeAgo(transfer.createdAtSec, lang)}
              </Text>
              {phase === "completed" ? null : (
                <OnchainTransferPhasePill transfer={transfer} />
              )}
              {noMoneyMoved ? (
                <Text variant="caption" color="$colorMuted">
                  {t("onchainTransferNoMoneyMoved")}
                </Text>
              ) : null}
            </Row>
          </Stack>
        }
        trailing={
          amount === null ? null : (
            <Text
              variant="label"
              bold={phase === "completed"}
              color={
                phase !== "completed"
                  ? "$colorMuted"
                  : direction === "send"
                    ? "$dangerText"
                    : "$accentText"
              }
            >
              {phase === "completed" && direction === "send"
                ? `− ${formatDisplayedAmountText(amount)}`
                : formatDisplayedAmountText(amount)}
            </Text>
          )
        }
        chevron={false}
        onPress={() => push({ kind: "onchainTransfer", id: transfer.id })}
      />
    </Stack>
  );
}

function OnchainUnavailable() {
  const { t } = useTranslation();
  const tabsAtBottom = useTabsAtBottom();
  return (
    <EmptyState
      icon="Bitcoin"
      title={t("onchainTransferUnavailable")}
      action={
        <Button
          variant="secondary"
          onPress={() => openTab("wallet", tabsAtBottom)}
        >
          {t("wallet")}
        </Button>
      }
    />
  );
}

interface OnchainConfigGateProps {
  readonly children: (config: OnchainConfig) => ReactNode;
}

/**
 * Renders `children` with the operator's config once it loaded and allows a
 * new transfer; until then the screen shows why not, so nothing acts on a
 * config, limits or fee that are not known.
 */
export function OnchainConfigGate(props: OnchainConfigGateProps) {
  return useOnchainTransfersShown() ? (
    <NewTransferConfig {...props} />
  ) : (
    <OnchainUnavailable />
  );
}

function NewTransferConfig({ children }: OnchainConfigGateProps) {
  const { t } = useTranslation();
  const { config: appConfig, lifecycle } = useAtomValue(platformAtom);
  const state = useOnchainConfig(appConfig.onchainOperator);
  const { contactSupport } = useOnchainCommands();
  if (state.status === "unavailable") return <OnchainUnavailable />;
  if (state.status === "loading") return <LoadingState label={t("loading")} />;
  const { config } = state;
  const supportAction = {
    label: t("onchainTransferContactSupport"),
    onPress: () => contactSupport(null),
  };
  if (!isClientVersionSupported(config, appConfig.appVersion)) {
    return (
      <Stack gap="$md">
        <Notice
          tone="warning"
          title={t("onchainTransferUpdateRequired").replace(
            "{version}",
            config.minClientVersion ?? "",
          )}
          // The web reloads into the newest build; a phone updates from its store.
          {...(Platform.OS === "web"
            ? {
                action: {
                  label: t("pwaUpdateButton"),
                  onPress: () => lifecycle.reload(),
                },
              }
            : {})}
        />
        <ListRow
          icon="MessageCircle"
          title={supportAction.label}
          onPress={supportAction.onPress}
        />
      </Stack>
    );
  }
  if (config.paused) {
    return (
      <Notice
        tone="warning"
        title={t("onchainTransferPaused")}
        action={supportAction}
      />
    );
  }
  return <>{children(config)}</>;
}
