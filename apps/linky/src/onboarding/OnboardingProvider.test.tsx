import { Exit } from "effect";
import { act, useEffect } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { triggerPasswordManagerSeedSave } from "../platform/seedPasswordSave";
import { useOnboarding, type Onboarding } from "./onboarding";
import { OnboardingProvider } from "./OnboardingProvider";

vi.mock("../platform/seedPasswordSave", () => ({
  triggerPasswordManagerSeedSave: vi.fn(async () => "saved"),
}));
const publishProfile = vi.fn(async () => Exit.fail("offline"));
vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => ({ publishProfile, publishStatus: vi.fn() }),
}));

const renderOnboarding = async () => {
  const latest: { onboarding: Onboarding | null } = { onboarding: null };
  function Probe() {
    const onboarding = useOnboarding();
    useEffect(() => {
      latest.onboarding = onboarding;
    });
    return null;
  }
  await render(
    <OnboardingProvider>
      <Probe />
    </OnboardingProvider>,
  );
  const onboarding = () => {
    if (latest.onboarding === null) throw new Error("not rendered");
    return latest.onboarding;
  };
  await act(async () => void (await onboarding().createAccount()));
  return onboarding;
};

beforeEach(() => {
  vi.mocked(triggerPasswordManagerSeedSave).mockClear();
  publishProfile.mockClear();
});

it("offers the new seed to the password manager under the profile's name before publishing the profile", async () => {
  const onboarding = await renderOnboarding();
  const seed = onboarding().draft?.slip39Seed;
  await act(async () => onboarding().setName("Alice"));
  await act(() => onboarding().confirmProfile());

  expect(seed).toBeTruthy();
  expect(triggerPasswordManagerSeedSave).toHaveBeenCalledWith({
    displayName: "Alice",
    password: seed,
  });
  expect(
    vi.mocked(triggerPasswordManagerSeedSave).mock.invocationCallOrder[0],
  ).toBeLessThan(publishProfile.mock.invocationCallOrder[0] ?? 0);
});

it("offers nothing while the profile has no name", async () => {
  const onboarding = await renderOnboarding();
  await act(async () => onboarding().setName(" "));
  await act(() => onboarding().confirmProfile());

  expect(triggerPasswordManagerSeedSave).not.toHaveBeenCalled();
  expect(onboarding().draft?.error).toBe("Enter a name.");
});
