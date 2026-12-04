import { Stack } from "expo-router";
import { OnboardingProvider } from "../../src/onboarding/OnboardingProvider";
import { UpdateBanner } from "../../src/push/UpdateBanner";
import { InstallBanner } from "../../src/shell/InstallBanner";

export default function OnboardingLayout() {
  return (
    <OnboardingProvider>
      <UpdateBanner />
      <InstallBanner />
      <Stack screenOptions={{ headerShown: false }} />
    </OnboardingProvider>
  );
}
