import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Button, IconButton, Stack, TextField } from "@linky-fit/ui";
import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { useState, type ClipboardEvent } from "react";
import {
  OnboardingStep,
  StepHeading,
} from "../../src/onboarding/OnboardingChrome";
import {
  useOnboarding,
  type RestoreResult,
} from "../../src/onboarding/onboarding";

export default function Restore() {
  const { t } = useTranslation();
  const router = useRouter();
  const { busy, restore } = useOnboarding();
  const [backup, setBackup] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<string>();
  const disabled = busy || !backup.trim();

  const failureMessages: Record<Exclude<RestoreResult, "restored">, string> = {
    empty: t("onboardingInvalidSeed"),
    invalid: t("onboardingInvalidSeed"),
    failed: t("restoreFailed"),
    secretsUnavailable: `${t("secretsUnavailableTitle")}. ${t("secretsUnavailableBody")}`,
  };

  const submit = async () => {
    if (disabled) return;
    setError(undefined);
    const result = await restore(backup);
    if (result !== "restored") setError(failureMessages[result]);
  };

  const write = (value: string) => {
    setError(undefined);
    setBackup(value.replace(/[\r\n]+/g, " "));
  };

  const pasteFromClipboard = async () => {
    const text = (await Clipboard.getStringAsync().catch(() => null))?.trim();
    if (text === undefined) setError(t("pasteNotAvailable"));
    else if (!text) setError(t("pasteEmpty"));
    else write(text);
  };

  // Browsers strip line breaks from password inputs, joining adjacent words.
  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData("text");
    if (!/[\r\n]/.test(text)) return;
    event.preventDefault();
    const input = event.currentTarget;
    input.setRangeText(
      text.replace(/[\r\n]+/g, " "),
      input.selectionStart ?? input.value.length,
      input.selectionEnd ?? input.value.length,
      "end",
    );
    write(input.value);
  };

  return (
    <OnboardingStep
      onBack={() => router.back()}
      busy={busy}
      actions={
        <Button
          loading={busy}
          disabled={disabled}
          onPress={() => void submit()}
        >
          {t("onboardingReturnConfirm")}
        </Button>
      }
    >
      <StepHeading
        title={t("onboardingReturnTitle")}
        hint={t("onboardingReturnIntro")}
      />
      <Stack gap="$md">
        <TextField
          label={t("masterKeys")}
          value={backup}
          onChangeText={write}
          onPaste={onPaste}
          error={error}
          disabled={busy}
          type={visible ? "text" : "password"}
          autoComplete="current-password"
          name="password"
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          enterKeyHint="go"
          onSubmitEditing={() => void submit()}
          trailing={
            <IconButton
              icon={visible ? "EyeOff" : "Eye"}
              size="sm"
              accessibilityLabel={
                visible ? t("masterKeysHide") : t("masterKeysShow")
              }
              disabled={busy}
              onPress={() => setVisible((current) => !current)}
            />
          }
        />
        <Button
          variant="secondary"
          icon="ClipboardPaste"
          onPress={() => void pasteFromClipboard()}
          disabled={busy}
        >
          {t("onboardingReturnPasteButton")}
        </Button>
      </Stack>
    </OnboardingStep>
  );
}
