import { describe, expect, it } from "vitest";
import { contactsOnboardingTasksOf } from "./useContactsOnboardingProgress";

const nothingDone = {
  beaconEnabled: false,
  beaconSupported: false,
  cashuBalance: 0,
  contactsCount: 0,
  contactsOnboardingHasBackedUpKeys: false,
  contactsOnboardingHasPaid: false,
  contactsOnboardingHasSentMessage: false,
  hasContactGroups: false,
  hasLinkyName: false,
  hasListings: false,
  hasProxyPaymentSetup: false,
  hasSupportedLinky: false,
  t: (key: string) => key,
};

const doneKeys = (input: Partial<typeof nothingDone>) =>
  contactsOnboardingTasksOf({ ...nothingDone, ...input })
    .tasks.filter((task) => task.done)
    .map((task) => task.key);

describe("contactsOnboardingTasksOf", () => {
  it("marks each task done by what the user did", () => {
    expect(doneKeys({})).toEqual([]);
    expect(doneKeys({ contactsCount: 1 })).toEqual(["add_contact"]);
    expect(doneKeys({ contactsOnboardingHasSentMessage: true })).toEqual([
      "message",
    ]);
    expect(doneKeys({ cashuBalance: 1 })).toEqual(["topup"]);
    expect(doneKeys({ contactsOnboardingHasBackedUpKeys: true })).toEqual([
      "backup_keys",
    ]);
    expect(doneKeys({ contactsOnboardingHasPaid: true })).toEqual(["pay"]);
    expect(doneKeys({ hasLinkyName: true })).toEqual(["linky_name"]);
    expect(doneKeys({ hasContactGroups: true })).toEqual(["groups"]);
    expect(doneKeys({ hasProxyPaymentSetup: true })).toEqual(["proxy_payment"]);
    expect(doneKeys({ hasListings: true })).toEqual(["listings"]);
    expect(doneKeys({ hasSupportedLinky: true })).toEqual(["support"]);
    expect(doneKeys({ beaconSupported: true, beaconEnabled: true })).toEqual([
      "beacon",
    ]);
  });

  it("lists the beacon only where one can run, and counts the progress", () => {
    const withoutBeacon = contactsOnboardingTasksOf({
      ...nothingDone,
      contactsCount: 2,
      cashuBalance: 5,
    });
    expect(withoutBeacon.tasks.map((task) => task.key)).not.toContain("beacon");
    expect(withoutBeacon).toMatchObject({ done: 2, total: 10, percent: 20 });
    expect(
      contactsOnboardingTasksOf({ ...nothingDone, beaconSupported: true })
        .total,
    ).toBe(11);
  });
});
