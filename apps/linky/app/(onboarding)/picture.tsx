import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  Avatar,
  Button,
  Notice,
  OptionTile,
  Row,
  Stack,
  Text,
} from "@linky-fit/ui";
import { Redirect, useRouter } from "expo-router";
import {
  OnboardingStep,
  StepHeading,
} from "../../src/onboarding/OnboardingChrome";
import { useOnboarding } from "../../src/onboarding/onboarding";

export default function ProfilePicture() {
  const { t } = useTranslation();
  const router = useRouter();
  const { busy, draft, shuffleAvatar, confirmProfile } = useOnboarding();
  if (draft === null) return <Redirect href="/" />;

  return (
    <OnboardingStep
      onBack={() => router.back()}
      busy={busy}
      actions={
        <Button loading={busy} onPress={() => void confirmProfile()}>
          {t("onboardingConfirmProfile")}
        </Button>
      }
    >
      <StepHeading title={t("onboardingPictureTitle")} />
      <Stack alignItems="center" gap="$sm">
        <Avatar
          name={draft.name || t("profileNoName")}
          uri={draft.pictureUrl}
          size="lg"
        />
        <Text variant="title" textAlign="center">
          {draft.name}
        </Text>
      </Stack>
      <Row gap="$sm" alignItems="stretch" justifyContent="center">
        <OptionTile
          flex={1}
          icon="RefreshCcw"
          label={t("shuffleAvatar")}
          onPress={shuffleAvatar}
          disabled={busy}
          selected
        />
      </Row>
      {draft.error ? <Notice tone="danger" title={draft.error} /> : null}
    </OnboardingStep>
  );
}
