import { Icon, Stack, Text } from "@linky-fit/ui";

/** Why the camera shows nothing, in place of its picture. */
export function ScanCameraNotice({ message }: { readonly message: string }) {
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
    </Stack>
  );
}
