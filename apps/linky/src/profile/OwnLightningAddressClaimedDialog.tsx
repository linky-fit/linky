import { useAtom } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { claimedOwnLightningAddressAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import { Button, Dialog, Icon, Pill, Stack, Text } from "@linky-fit/ui";

/** Thanks the user for a bought linky.fit address and shows what they can do with it. */
export function OwnLightningAddressClaimedDialog() {
  const { t } = useTranslation();
  const [lightningAddress, setLightningAddress] = useAtom(
    claimedOwnLightningAddressAtom,
  );
  if (lightningAddress === null) return null;
  const close = () => setLightningAddress(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={t("claimOwnLightningAddressCongratsTitle")}
      testID="profile-own-ln-address-claimed"
      actions={
        <Button onPress={close}>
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
