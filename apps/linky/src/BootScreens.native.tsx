import {
  isLang,
  translations,
  type I18nKey,
} from "@linky-fit/linky-core/i18n/index";
import { Button, LoadingState, Screen, ScrollView, Text } from "@linky-fit/ui";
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
    return <AppFailure title="errorPrefix" error={status.error} />;
  return (
    <Screen flex={1} justifyContent="center">
      <LoadingState label="Linky" />
    </Screen>
  );
}

// Shown before the registry holds the language preference or after it was lost, so it speaks the device's language.
export function AppFailure({
  title,
  error,
}: {
  readonly title: I18nKey;
  readonly error: unknown;
}) {
  const prefix = deviceLanguage().slice(0, 2).toLowerCase();
  const copy = translations[isLang(prefix) ? prefix : "en"];
  return (
    <ScrollView flex={1} contentContainerStyle={{ flexGrow: 1 }}>
      <Screen justifyContent="center" gap="$lg">
        <Text variant="heading">{copy[title]}</Text>
        <Text color="$dangerText">{redactDiagnosticText(String(error))}</Text>
        <Button onPress={restartApp}>{copy.reloadApp}</Button>
      </Screen>
    </ScrollView>
  );
}
