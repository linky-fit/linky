import { useTranslation } from "@linky-fit/linky-core/react/shell";
import { Button, Dialog, Icon, Notice, Stack, Text } from "@linky-fit/ui";

export type NfcWriteKind = "profile" | "token";

function NfcWriteIllustration() {
  return (
    <Stack
      aria-hidden
      width="$qr"
      height="$qr"
      alignSelf="center"
      alignItems="center"
      justifyContent="center"
      borderRadius="$pill"
      backgroundColor="$infoSoft"
    >
      <Stack
        width="$controlLg"
        height="$hero"
        padding="$sm"
        borderRadius="$card"
        backgroundColor="$background"
      >
        <Stack flex={1} borderRadius="$sm" backgroundColor="$infoSoft" />
      </Stack>
      <Stack position="absolute">
        <Icon name="Radio" size="xl" color="$info" />
      </Stack>
    </Stack>
  );
}

/** Android's wait for a tag, which has no system sheet as iOS has. */
export function NfcWriteDialog({
  kind,
  open,
  onCancel,
}: {
  readonly kind: NfcWriteKind;
  readonly open: boolean;
  readonly onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
      title={t("nfcWriteReadyTitle")}
      description={t("nfcWriteReadySubtitle")}
      actions={
        <Button variant="secondary" onPress={onCancel}>
          {t("payCancel")}
        </Button>
      }
    >
      <Notice tone="warning" title={t("nfcWriteReplacesAll")} />
      <Stack paddingVertical="$xxl">
        <NfcWriteIllustration />
      </Stack>
      <Stack alignItems="center" gap="$sm" paddingBottom="$lg">
        <Text eyebrow color="$infoText" textAlign="center">
          {t(
            kind === "profile" ? "nfcWriteProfileLabel" : "nfcWriteTokenLabel",
          )}
        </Text>
        <Text color="$colorMuted" textAlign="center">
          {t(
            kind === "profile"
              ? "nfcWriteReadyProfileBody"
              : "nfcWriteReadyTokenBody",
          )}
        </Text>
      </Stack>
    </Dialog>
  );
}
