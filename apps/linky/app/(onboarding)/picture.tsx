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
import { useState } from "react";
import {
  OnboardingStep,
  StepHeading,
} from "../../src/onboarding/OnboardingChrome";
import { useOnboarding } from "../../src/onboarding/onboarding";
import { SelfieCapture } from "../../src/profile/SelfieCapture";
import { useAvatarPhoto } from "../../src/profile/useAvatarPhoto";

export default function ProfilePicture() {
  const { t } = useTranslation();
  const router = useRouter();
  const { busy, draft, shuffleAvatar, setPhoto, photoFailed, confirmProfile } =
    useOnboarding();
  const [selfieOpen, setSelfieOpen] = useState(false);
  const photo = useAvatarPhoto({ onSelected: setPhoto, onError: photoFailed });
  if (draft === null) return <Redirect href="/" />;
  const applySelfie = (dataUrl: string) => {
    setSelfieOpen(false);
    setPhoto(dataUrl);
  };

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
      {photo.ui}
      {selfieOpen ? (
        <SelfieCapture
          onCancel={() => setSelfieOpen(false)}
          onCaptured={applySelfie}
          onError={photoFailed}
        />
      ) : null}
      <Row gap="$sm" alignItems="stretch" justifyContent="center">
        <OptionTile
          flex={1}
          icon="ImageUp"
          label={t("profileUploadPhoto")}
          onPress={photo.pick}
          disabled={busy}
        />
        <OptionTile
          flex={1}
          icon="Camera"
          label={t("onboardingTakePhoto")}
          onPress={() => setSelfieOpen(true)}
          disabled={busy}
        />
        <OptionTile
          flex={1}
          icon="RefreshCcw"
          label={t("shuffleAvatar")}
          onPress={shuffleAvatar}
          disabled={busy}
          selected={!draft.pictureUrl.startsWith("data:")}
        />
      </Row>
      {draft.error ? <Notice tone="danger" title={draft.error} /> : null}
    </OnboardingStep>
  );
}
