import { expect, it } from "vitest";
import { installDistribution } from "../../platform/features";
import { contactsOnboardingTasksOf } from "./useContactsOnboardingProgress";

it("can finish onboarding without buying a name or supporting Linky on the App Store", () => {
  const tasks = () =>
    contactsOnboardingTasksOf({
      beaconEnabled: false,
      beaconSupported: false,
      cashuBalance: 1,
      contactsCount: 1,
      contactsOnboardingHasBackedUpKeys: true,
      contactsOnboardingHasPaid: true,
      contactsOnboardingHasSentMessage: true,
      hasContactGroups: true,
      hasLinkyName: false,
      hasListings: true,
      hasProxyPaymentSetup: true,
      hasSupportedLinky: false,
      t: (key) => key,
    });
  installDistribution("appStore");
  expect(tasks().percent).toBe(100);
  installDistribution("web");
  expect(
    tasks()
      .tasks.filter((task) => !task.done)
      .map((task) => task.key),
  ).toEqual(["linky_name", "support"]);
});
