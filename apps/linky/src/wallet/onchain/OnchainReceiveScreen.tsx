import { formatServiceFeePercent } from "@linky-fit/linky-core/lib/onchainTransferLabels";
import { openOnchainReceive } from "@linky-fit/linky-core/lib/onchainTransfers";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useOnchainTransfers } from "@linky-fit/linky-core/react/wallet/useOnchainTransfers";
import {
  serviceFeeBasisPoints,
  type OnchainConfig,
} from "@linky-fit/onchain-transfer";
import {
  Button,
  EmptyState,
  Icon,
  Row,
  Stack,
  Text,
  type IconName,
} from "@linky-fit/ui";
import { useRef, useState } from "react";
import { AppScreen } from "../../navigation/AppScreen";
import {
  openTab,
  useNavigate,
  useTabsAtBottom,
} from "../../navigation/navigate";
import { useSingleFlight } from "../useSingleFlight";
import { OnchainConfigGate } from "./OnchainParts";
import { useOnchainCommands } from "./useOnchainCommands";

interface OnchainReceiveIntroProps {
  readonly config: OnchainConfig;
  readonly busy: boolean;
  /** Shows the deposit address: an open one, or a fresh one from the operator. */
  readonly onShowAddress: () => void;
}

/** What to know before depositing: how long it takes, the limits, the fee and where a refused deposit goes. */
export function OnchainReceiveIntro({
  config,
  busy,
  onShowAddress,
}: OnchainReceiveIntroProps) {
  const { lang, t } = useTranslation();
  const { formatDisplayedAmountText: amountText } = useDisplayAmounts();
  const tabsAtBottom = useTabsAtBottom();
  const min = config.minReceiveAmount;
  if (min === undefined) {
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
  const points: ReadonlyArray<[IconName, string]> = [
    ["Clock", t("onchainReceiveIntroSettlement")],
    [
      "Bitcoin",
      t("onchainReceiveIntroRange")
        .replace("{min}", amountText(min))
        .replace("{max}", amountText(config.maxReceiveAmount)),
    ],
    [
      "Coins",
      t("onchainReceiveIntroFee").replace(
        "{fee}",
        formatServiceFeePercent(serviceFeeBasisPoints(config, "receive"), lang),
      ),
    ],
    ["ArrowDownToLine", t("onchainReceiveIntroRefund")],
  ];
  return (
    <Stack gap="$lg">
      <Stack gap="$lg" paddingVertical="$md">
        {points.map(([icon, text]) => (
          <Row key={icon} gap="$md" alignItems="flex-start">
            <Icon name={icon} color="$colorMuted" />
            <Text flex={1}>{text}</Text>
          </Row>
        ))}
      </Stack>
      <Button
        icon="QrCode"
        loading={busy}
        onPress={onShowAddress}
        testID="onchain-receive-show-address"
      >
        {t("onchainReceiveShowAddress")}
      </Button>
    </Stack>
  );
}

function OnchainReceive({ config }: { readonly config: OnchainConfig }) {
  const { replace } = useNavigate();
  const transfers = useOnchainTransfers();
  const { requestOnchainTransfer } = useOnchainCommands();
  // The screen stays pressable while the stack animates it away, so one tap asks the operator once.
  const requested = useRef(false);
  const [done, setDone] = useState(false);
  const showAddress = useSingleFlight(async () => {
    if (requested.current) return;
    // The address stays the same until something arrives at it.
    const open = openOnchainReceive(transfers);
    if (open !== null) replace({ kind: "onchainTransfer", id: open.id });
    else {
      const asked = await requestOnchainTransfer(
        { direction: "receive", amount: null, payoutAddress: "" },
        config,
      );
      if (!asked) return;
    }
    requested.current = true;
    setDone(true);
  });
  return (
    <OnchainReceiveIntro
      config={config}
      busy={showAddress.busy || done}
      onShowAddress={() => void showAddress.run()}
    />
  );
}

/** An on-chain receive: what to know first, then the deposit address of an open receive or a new one. */
export function OnchainReceiveScreen() {
  return (
    <AppScreen route={{ kind: "onchainReceive" }}>
      <OnchainConfigGate>
        {(config) => <OnchainReceive config={config} />}
      </OnchainConfigGate>
    </AppScreen>
  );
}
