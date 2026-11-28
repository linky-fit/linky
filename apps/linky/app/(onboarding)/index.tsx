import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  BrandHero,
  Button,
  LoadingState,
  Notice,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useRouter } from "expo-router";
import { useState } from "react";
import { OnboardingStep } from "../../src/onboarding/OnboardingChrome";
import { useOnboarding } from "../../src/onboarding/onboarding";

export default function Welcome() {
  const { t } = useTranslation();
  const router = useRouter();
  const { busy, createAccount } = useOnboarding();
  const [failed, setFailed] = useState(false);

  const create = async () => {
    setFailed(false);
    if (await createAccount()) router.push("/name");
    else setFailed(true);
  };

  return (
    <OnboardingStep
      showAppearance
      busy={busy}
      actions={
        busy ? (
          <LoadingState label={t("onboardingStep2")} />
        ) : (
          <>
            {failed ? (
              <Notice tone="danger" title={t("onboardingCreateFailed")} />
            ) : null}
            <Button onPress={() => void create()}>
              {t("onboardingCreate")}
            </Button>
            <Button variant="secondary" onPress={() => router.push("/restore")}>
              {t("onboardingReturn")}
            </Button>
            <Text variant="caption" color="$colorMuted" textAlign="center">
              {t("onboardingCreateHint")}
            </Text>
          </>
        )
      }
    >
      <Stack alignItems="center" gap="$huge">
        <BrandHero />
        <Stack gap="$xs">
          <Text variant="display" textAlign="center">
            {t("onboardingTitle")}
          </Text>
          <Text color="$colorMuted" textAlign="center">
            {t("onboardingSubtitle")}
          </Text>
        </Stack>
      </Stack>
    </OnboardingStep>
  );
}
