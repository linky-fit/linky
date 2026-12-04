import { Stack } from "expo-router";
import { OnboardingProvider } from "../../src/onboarding/OnboardingProvider";
import { UpdateBanner } from "../../src/push/UpdateBanner";

export default function OnboardingLayout() {
  return (
    <OnboardingProvider>
      <UpdateBanner />
      <Stack screenOptions={{ headerShown: false }} />
    </OnboardingProvider>
  );
}
