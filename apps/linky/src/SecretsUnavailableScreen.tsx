import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Button, Screen, Stack, Text } from "@linky-fit/ui";
import { restartApp } from "./platform/restart";

/** The secure store did not answer, so whether this device holds an account is unknown. */
export function SecretsUnavailableScreen() {
  const { t } = useTranslation();
  return (
    <Screen flex={1} justifyContent="center" gap="$lg">
      <Stack gap="$xs">
        <Text variant="heading">{t("secretsUnavailableTitle")}</Text>
        <Text color="$colorMuted">{t("secretsUnavailableBody")}</Text>
      </Stack>
      <Button onPress={restartApp}>{t("secretsUnavailableRetry")}</Button>
    </Screen>
  );
}
