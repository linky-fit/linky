import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Button, Dialog, Icon, Pill, Stack, Text } from "@linky-fit/ui";

/** Thanks the user for a bought linky.fit address and shows what they can do with it. */
export function OwnLightningAddressClaimedDialog({
  lightningAddress,
  onClose,
}: {
  readonly lightningAddress: string;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("claimOwnLightningAddressCongratsTitle")}
      testID="profile-own-ln-address-claimed"
      actions={
        <Button onPress={onClose}>
          {t("claimOwnLightningAddressCongratsAction")}
        </Button>
      }
    >
      <Stack gap="$md" alignItems="center">
        <Pill label={lightningAddress} leading={<Icon name="Zap" />} />
        <Text color="$colorSubtle" textAlign="center">
          {t("claimOwnLightningAddressCongratsBody")}
        </Text>
      </Stack>
    </Dialog>
  );
}
