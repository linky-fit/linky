import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { Button, TextField } from "@linky-fit/ui";
import { Redirect, useRouter } from "expo-router";
import { useState } from "react";
import {
  OnboardingStep,
  StepHeading,
} from "../../src/onboarding/OnboardingChrome";
import { useOnboarding } from "../../src/onboarding/onboarding";

export default function ProfileName() {
  const { t } = useTranslation();
  const router = useRouter();
  const { busy, draft, setName } = useOnboarding();
  const [error, setError] = useState<string | null>(null);
  if (draft === null) return <Redirect href="/" />;

  const next = () => {
    if (!draft.name.trim()) {
      setError(t("onboardingNameRequired"));
      return;
    }
    router.push("/picture");
  };

  return (
    <OnboardingStep
      onBack={() => router.back()}
      busy={busy}
      actions={<Button onPress={next}>{t("continue")}</Button>}
    >
      <StepHeading
        title={t("onboardingNameTitle")}
        hint={t("onboardingNameHint")}
      />
      <TextField
        label={t("name")}
        hideLabel
        value={draft.name}
        onChangeText={(value) => {
          setError(null);
          setName(value);
        }}
        onSubmitEditing={next}
        placeholder={t("namePlaceholder")}
        autoComplete="nickname"
        autoCapitalize="words"
        autoCorrect={false}
        autoFocus
        textAlign="center"
        fontSize="$title"
        error={error ?? undefined}
      />
    </OnboardingStep>
  );
}
