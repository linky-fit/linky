import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Platform } from "react-native";
import { openSettings } from "../platform/openSettings";
import { Button, Icon, Stack, Text } from "@linky-fit/ui";

/** Why the camera shows nothing, in place of its picture. */
export function ScanCameraNotice({
  message,
  denied,
}: {
  readonly message: string;
  readonly denied?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Stack
      flex={1}
      justifyContent="center"
      alignItems="center"
      gap="$sm"
      padding="$xl"
      role="alert"
      testID="scan-camera-notice"
    >
      <Icon name="Camera" size="lg" color="$colorMuted" />
      <Text textAlign="center" color="$colorMuted">
        {message}
      </Text>
      {denied && Platform.OS === "ios" && (
        <Button variant="secondary" onPress={openSettings}>
          {t("settings")}
        </Button>
      )}
    </Stack>
  );
}
