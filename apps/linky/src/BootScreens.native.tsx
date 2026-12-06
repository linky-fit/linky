import { isLang, translations } from "@linky-fit/linky-core/i18n/index";
import { Button, LoadingState, Screen, Text } from "@linky-fit/ui";
import type { BootStatus } from "./bootStatus";
import { redactDiagnosticText } from "./platform/bootDiagnosticRedaction";
import { deviceLanguage } from "./platform/deviceLanguage";
import { restartApp } from "./platform/restart";

/** A phone's boot shows only its loading screen or its failure. */
export function BootNotice({
  status,
}: {
  readonly status: Exclude<BootStatus, { readonly _tag: "Booted" }>;
}) {
  if (status._tag === "Failed")
    return <BootFailure error={redactDiagnosticText(String(status.error))} />;
  return (
    <Screen flex={1} justifyContent="center">
      <LoadingState label="Linky" />
    </Screen>
  );
}

// Shown before the registry holds the language preference, so it speaks the device's language.
export function BootFailure({ error }: { readonly error: string }) {
  const prefix = deviceLanguage().slice(0, 2).toLowerCase();
  const copy = translations[isLang(prefix) ? prefix : "en"];
  return (
    <Screen flex={1} justifyContent="center" gap="$lg">
      <Text variant="heading">{copy.errorPrefix}</Text>
      <Text color="$dangerText">{error}</Text>
      <Button onPress={restartApp}>{copy.reloadApp}</Button>
    </Screen>
  );
}
