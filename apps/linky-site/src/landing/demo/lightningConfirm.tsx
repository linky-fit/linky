import {
  Amount,
  Button,
  IconButton,
  ListRow,
  MediaFrame,
  OptionTile,
  PaymentBanner,
  Row,
  Stack,
  Text,
  type IconName,
} from "@linky-fit/ui";
import { enterScale, shadow } from "@linky-fit/ui/tokens";
import { DemoBody, DemoTabBar, DemoTopBar } from "./chrome";
import { fill } from "./fill";
import { FlowScenes, Tap } from "./flow";
import { lightningConfirmCues } from "./lightningConfirmCues";
import { noop } from "./noop";
import { useFlow } from "./playback";

/** The Wallet tab with its balance, History and the Receive and Send buttons. */
function WalletScene({
  balance,
  tapSend = false,
}: {
  balance: string;
  tapSend?: boolean;
}) {
  const action = (icon: "ArrowDownRight" | "ArrowUpRight", label: string) => (
    <Button
      flex={1}
      icon={icon}
      minHeight="$controlLg"
      borderRadius="$pill"
      onPress={noop}
    >
      {label}
    </Button>
  );
  return (
    <>
      <DemoTopBar title="Wallet" trailing="ScanLine" />
      <DemoBody justifyContent="space-between" paddingBottom="$lg">
        <Stack alignItems="center" gap="$xs" paddingTop="$xxl">
          <Amount value={balance} unit="sat" size="xl" />
          <Button variant="ghost" size="sm" icon="History" onPress={noop}>
            History
          </Button>
        </Stack>
        <Row gap="$sm">
          {action("ArrowDownRight", "Receive")}
          <Tap on={tapSend} flex={1}>
            {action("ArrowUpRight", "Send")}
          </Tap>
        </Row>
      </DemoBody>
      <DemoTabBar active="wallet" />
    </>
  );
}

const scanActions: readonly [IconName, string][] = [
  ["ClipboardPaste", "Paste"],
  ["BadgePlus", "Issue"],
  ["Images", "Gallery"],
];

/** The full-screen Send scanner, with a touch on Paste. */
function SendScanScene({ tapPaste }: { tapPaste: boolean }) {
  return (
    <Stack flex={1} gap="$md" padding="$xl" paddingBottom="$huge">
      <Row>
        <Text flex={1} variant="title">
          Send
        </Text>
        <IconButton
          icon="X"
          size="sm"
          accessibilityLabel="Close"
          onPress={noop}
        />
      </Row>
      <MediaFrame accessibilityLabel="Camera preview" fill>
        <Stack flex={1} backgroundColor="$bezel" />
      </MediaFrame>
      <Stack gap="$sm">
        <ListRow icon="Keyboard" title="Type recipient" onPress={noop} />
        <ListRow
          icon="Bitcoin"
          title="Send to on-chain wallet"
          onPress={noop}
        />
        <Row gap="$sm" alignItems="stretch">
          {scanActions.map(([icon, label]) => (
            <Tap key={label} on={tapPaste && label === "Paste"} flex={1}>
              <OptionTile
                label={label}
                icon={icon}
                flexGrow={1}
                onPress={noop}
              />
            </Tap>
          ))}
        </Row>
      </Stack>
    </Stack>
  );
}

const caption = (text: string, bold = false) => (
  <Text variant="caption" bold={bold} color="$colorMuted" textAlign="center">
    {text}
  </Text>
);

/** The app's centered Lightning invoice confirmation, its Pay button waiting for the fee estimate. */
function InvoiceConfirmDialog({
  quoted,
  tapPay,
  closing,
}: {
  quoted: boolean;
  tapPay: boolean;
  closing: boolean;
}) {
  return (
    <Stack
      {...fill}
      zIndex="$overlay"
      justifyContent="center"
      alignItems="center"
      padding="$xxl"
      className={closing ? "flow-overlay-out" : ""}
    >
      <Stack className="flow-fade-in" {...fill} backgroundColor="$scrim" />
      <Stack
        position="relative"
        gap="$md"
        padding="$xl"
        width="$sheetWidth"
        maxWidth="100%"
        borderRadius="$card"
        backgroundColor="$surface"
        boxShadow={shadow.floating}
        transition="base"
        enterStyle={{ opacity: 0, scale: enterScale.subtle }}
      >
        <Stack alignItems="center" gap="$sm" paddingBottom="$lg">
          <Amount value="15,000" unit="sat" size="md" />
          {caption("Hardware wallet order")}
          {caption(
            quoted ? "Plus up to 150 sat in fees" : "Estimating the fee…",
            true,
          )}
        </Stack>
        <Stack gap="$sm">
          <Tap on={tapPay}>
            <Button disabled={!quoted} onPress={noop}>
              Pay
            </Button>
          </Tap>
          <Button variant="secondary" onPress={noop}>
            Cancel
          </Button>
        </Stack>
      </Stack>
    </Stack>
  );
}

/** Dave pastes a 15,000 sat invoice, above the auto-pay limit, confirms it once the fee cap shows and pays 3 sat in fees. */
export function LightningConfirmScreen() {
  const at = useFlow(lightningConfirmCues);
  const current = [at("scan"), at("confirm")].filter(Boolean).length;
  return (
    <Stack flex={1} position="relative">
      <FlowScenes
        current={current}
        scenes={[
          { node: <WalletScene balance="158,420" tapSend={at("tapSend")} /> },
          {
            node: <SendScanScene tapPaste={at("tapPaste")} />,
            enter: "modal",
          },
          {
            node: <WalletScene balance={at("sent") ? "143,417" : "158,420"} />,
          },
        ]}
      />
      {at("confirm") ? (
        <InvoiceConfirmDialog
          quoted={at("quoted")}
          tapPay={at("tapPay")}
          closing={at("sending")}
        />
      ) : null}
      {at("sending") ? (
        <PaymentBanner
          title={at("sent") ? "Sent" : "Sending…"}
          amount="15,000"
          unit="sat"
          direction="out"
          pending={!at("sent")}
          contained
          onDismiss={noop}
        />
      ) : null}
    </Stack>
  );
}
