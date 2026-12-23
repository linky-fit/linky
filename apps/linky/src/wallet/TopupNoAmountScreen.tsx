import { useAtomValue } from "@linky-fit/linkstr-react";
import { useApplyDefaultMint } from "@linky-fit/linky-core/react/wallet/useApplyDefaultMint";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { formatShortLightningAddress } from "@linky-fit/linky-core/utils/formatting";
import { Button, QRCode, Stack, Text } from "@linky-fit/ui";
import { useCopyText } from "../contacts/clipboard";
import { AppScreen } from "../navigation/AppScreen";
import { MintPicker } from "./mints/MintNewScreen";
import { useMintPicker } from "./mints/useMintPicker";

/** Choosing the default mint gives the identity its address, so the screen then shows the QR. */
function ChooseDefaultMint({
  picker,
}: {
  readonly picker: ReturnType<typeof useMintPicker>;
}) {
  const { t } = useTranslation();
  const { config } = useAtomValue(platformAtom);
  const applyDefaultMint = useApplyDefaultMint(config.npubCash.serverUrl);
  return (
    <Stack gap="$md">
      <Stack gap="$xs">
        <Text variant="title" role="heading">
          {t("mintChooseDefault")}
        </Text>
        <Text color="$colorMuted">{t("topupNoAmountNeedsMint")}</Text>
      </Stack>
      <MintPicker
        picker={picker}
        makeDefault={async (mint) => {
          await applyDefaultMint(mint);
        }}
      />
    </Stack>
  );
}

/** The user's own lightning address, which takes any amount. */
export function TopupNoAmountScreen() {
  const { t } = useTranslation();
  const picker = useMintPicker();
  const copyText = useCopyText();
  const target = (
    useEffectiveProfile().effectiveMyLightningAddress ?? ""
  ).trim();
  return (
    <AppScreen
      route={{ kind: "topupNoAmount" }}
      onBack={target ? undefined : picker.backToList}
    >
      {target ? (
        <Stack gap="$lg">
          <QRCode
            testID="topup-address-qr"
            value={target}
            accessibilityLabel={t("copy")}
            onPress={() => void copyText(target)}
          />
          <Text variant="label" color="$colorSubtle" textAlign="center">
            {formatShortLightningAddress(target)}
          </Text>
          <Button
            icon="Copy"
            testID="topup-invoice-copy"
            onPress={() => void copyText(target)}
          >
            {t("copy")}
          </Button>
        </Stack>
      ) : (
        <ChooseDefaultMint picker={picker} />
      )}
    </AppScreen>
  );
}
