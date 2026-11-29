import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { formatShortLightningAddress } from "@linky-fit/linky-core/utils/formatting";
import { Button, EmptyState, QRCode, Stack, Text } from "@linky-fit/ui";
import { useCopyText } from "../contacts/clipboard";
import { AppScreen } from "../navigation/AppScreen";

/** The user's own lightning address, which takes any amount. */
export function TopupNoAmountScreen() {
  const { t } = useTranslation();
  const copyText = useCopyText();
  const target = (
    useEffectiveProfile().effectiveMyLightningAddress ?? ""
  ).trim();
  return (
    <AppScreen route={{ kind: "topupNoAmount" }}>
      {target ? (
        <Stack gap="$lg">
          <QRCode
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
        <EmptyState title={t("topupNoAmountMissingAddress")} />
      )}
    </AppScreen>
  );
}
