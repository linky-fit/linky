import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  BrandHero,
  Button,
  LoadingState,
  Notice,
  Row,
  Stack,
  Text,
} from "@linky-fit/ui";
import { Link, useRouter } from "expo-router";
import { useState } from "react";
import { OnboardingStep } from "../../src/onboarding/OnboardingChrome";
import { supportsAmber } from "../../src/platform/amber";
import { useOnboarding } from "../../src/onboarding/onboarding";

const legalLinks = [
  { label: "onboardingTermsOfService", href: "https://linky.fit/terms/" },
  { label: "privacyPolicy", href: "https://linky.fit/privacy.html" },
] as const;

export default function Welcome() {
  const { t } = useTranslation();
  const router = useRouter();
  const { busy, createAccount, createWithAmber } = useOnboarding();
  const [amberFailed, setAmberFailed] = useState(false);
  const [failed, setFailed] = useState(false);

  const create = async () => {
    setAmberFailed(false);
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
            {supportsAmber ? (
              <>
                {amberFailed ? (
                  <Notice tone="danger" title={t("amberFailed")} />
                ) : null}
                <Button
                  variant="secondary"
                  onPress={async () => {
                    setFailed(false);
                    setAmberFailed(!(await createWithAmber()));
                  }}
                >
                  {t("amberConnect")}
                </Button>
                <Text variant="caption" textAlign="center" color="$colorMuted">
                  {t("amberNewWallet")} {t("amberPermissions")}
                </Text>
              </>
            ) : null}
            <Button variant="secondary" onPress={() => router.push("/restore")}>
              {t("onboardingReturn")}
            </Button>
            <Row justifyContent="center" flexWrap="wrap" rowGap="$none">
              {legalLinks.map(({ label, href }) => (
                <Link
                  key={href}
                  href={href}
                  asChild
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Text
                    render="a"
                    onPress={() =>
                      reportAppLog({
                        tag: "onboarding.legalLink",
                        summary: "Requested a legal document",
                        payload: { href },
                      })
                    }
                    variant="caption"
                    color="$colorMuted"
                    textDecorationLine="none"
                    paddingVertical="$xs"
                  >
                    {t(label)}
                  </Text>
                </Link>
              ))}
            </Row>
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
