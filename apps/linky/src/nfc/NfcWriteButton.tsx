import { useTranslation } from "@linky-fit/linky-core/react/shell";
import { Button, Text, type ButtonProps } from "@linky-fit/ui";
import { canWriteNfc } from "./nfc";

/**
 * Starts an NFC write, where the device can. The warning stands here because
 * a tag already at the phone is written as soon as the button is pressed, and
 * iOS then shows only the system's sheet.
 */
export function NfcWriteButton(props: Omit<ButtonProps, "icon" | "variant">) {
  const { t } = useTranslation();
  if (!canWriteNfc()) return null;
  return (
    <>
      <Text variant="caption" color="$colorMuted" textAlign="center">
        {t("nfcWriteReplacesAll")}
      </Text>
      <Button
        variant="secondary"
        icon="Radio"
        accessibilityHint={t("nfcWriteReplacesAll")}
        {...props}
      />
    </>
  );
}
