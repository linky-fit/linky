import { ContactId } from "@linky-fit/linksync";
import { describe, expect, it } from "vitest";
import type { ContactsGuideKey } from "../types/appTypes";
import { CONTACTS_GUIDE_STEPS } from "./contactsGuideSteps";
import {
  contactsGuideDoneByTask,
  followContactsGuide,
  type ContactsGuideVisit,
} from "./contactsGuideFollow";

const contact = ContactId.orThrow("AgICAgICAgICAgICAgICAg");

interface Walk {
  readonly beaconEnabled?: boolean;
  readonly doneAtStart?: boolean;
  readonly taskDone?: boolean;
}

/** The step ids the walkthrough shows after each visit, "end" once it ended, and the contact it leads to. */
const walk = (
  task: ContactsGuideKey,
  visits: ReadonlyArray<string | ContactsGuideVisit>,
  { beaconEnabled = false, doneAtStart = false, taskDone = false }: Walk = {},
) => {
  let step: number | null = 0;
  let prev: ContactsGuideVisit | null = null;
  let targetContactId: ContactId | null = null;
  const shown: string[] = [];
  for (const visit of visits) {
    const current =
      typeof visit === "string" ? { kind: visit, contactId: null } : visit;
    if (step !== null) {
      const follow = followContactsGuide({
        beaconEnabled,
        current,
        guide: { doneAtStart, step, task },
        prev,
        stepId: CONTACTS_GUIDE_STEPS[task][step]?.id ?? "",
        taskDone,
      });
      if (follow.targetContactId) targetContactId = follow.targetContactId;
      if (follow.step !== undefined) step = follow.step;
    }
    prev = current;
    shown.push(
      step === null ? "end" : (CONTACTS_GUIDE_STEPS[task][step]?.id ?? ""),
    );
  }
  return { shown, targetContactId };
};

const chat = { kind: "chat", contactId: contact };

describe("followContactsGuide", () => {
  it("follows the user through each task's screens", () => {
    expect(
      walk("support", ["contacts", "settings", "settingsSupport"]).shown,
    ).toEqual(["support_1", "support_2", "support_3"]);
    expect(
      walk("linky_name", ["contacts", "profile", "profileEdit"]).shown,
    ).toEqual(["linky_name_1", "linky_name_2", "linky_name_3"]);
    expect(
      walk("backup_keys", ["contacts", "settings", "settingsMasterKeys"]).shown,
    ).toEqual(["backup_keys_1", "backup_keys_2", "backup_keys_3"]);
    expect(
      walk("topup", ["contacts", "wallet", "topup", "topupInvoice"]).shown,
    ).toEqual(["topup_1", "topup_2", "topup_3", "topup_4"]);
    expect(
      walk("proxy_payment", ["contacts", "collaboration", "proxyPayments"])
        .shown,
    ).toEqual(["proxy_payment_1", "proxy_payment_2", "proxy_payment_3"]);
    expect(
      walk("listings", ["contacts", "collaboration", "listings", "listingNew"])
        .shown,
    ).toEqual(["listings_1", "listings_2", "listings_3", "listings_4"]);
  });

  it("advances only on the move the step asks for", () => {
    expect(walk("topup", ["contacts", "settings", "wallet"]).shown).toEqual([
      "topup_1",
      "topup_1",
      "topup_1",
    ]);
  });

  it("add_contact: shows the own code, the add button, and ends once the form closes", () => {
    expect(
      walk("add_contact", [
        "contacts",
        "profile",
        "contacts",
        "contactNew",
        "contacts",
      ]).shown,
    ).toEqual([
      "add_contact_1",
      "add_contact_2",
      "add_contact_3",
      "add_contact_4",
      "end",
    ]);
  });

  it("groups: keeps the opened contact and asks for a mention once the edit form closes", () => {
    const { shown, targetContactId } = walk("groups", [
      "contacts",
      chat,
      { kind: "contactEdit", contactId: contact },
      { kind: "contact", contactId: contact },
    ]);
    expect(shown).toEqual(["groups_1", "groups_2", "groups_3", "groups_4"]);
    expect(targetContactId).toBe(contact);
  });

  it("pay and message lead to the contact their card opened", () => {
    expect(
      walk("pay", [
        "contacts",
        chat,
        { kind: "contactPay", contactId: contact },
      ]),
    ).toEqual({ shown: ["pay_1", "pay_2", "pay_3"], targetContactId: contact });
    expect(walk("message", ["contacts", chat])).toEqual({
      shown: ["message_1", "message_2"],
      targetContactId: contact,
    });
    expect(walk("topup", ["contacts", chat]).targetContactId).toBeNull();
  });

  it("beacon: skips the switch step once the beacon is on, unless replaying", () => {
    // The second "cash" is the walkthrough following up on its own step change.
    const visits = ["contacts", "collaboration", "cash", "cash"];
    expect(walk("beacon", visits, { beaconEnabled: true }).shown).toEqual([
      "beacon_1",
      "beacon_2",
      "beacon_3",
      "beacon_4",
    ]);
    expect(
      walk("beacon", visits, { beaconEnabled: true, doneAtStart: true }).shown,
    ).toEqual(["beacon_1", "beacon_2", "beacon_3", "beacon_3"]);
    expect(walk("beacon", visits).shown).toEqual([
      "beacon_1",
      "beacon_2",
      "beacon_3",
      "beacon_3",
    ]);
  });

  it("ends a task the moment the user completes it, but replays a done one", () => {
    expect(
      walk("backup_keys", ["contacts", "settings"], { taskDone: true }).shown,
    ).toEqual(["end", "end"]);
    expect(
      walk("backup_keys", ["contacts", "settings"], {
        doneAtStart: true,
        taskDone: true,
      }).shown,
    ).toEqual(["backup_keys_1", "backup_keys_2"]);
  });
});

describe("contactsGuideDoneByTask", () => {
  it("reads each task's done flag, and a top-up from the balance", () => {
    const none = {
      cashuBalance: 0,
      hasBackedUpKeys: false,
      hasLinkyName: false,
      hasListings: false,
      hasPaid: false,
      hasSentMessage: false,
      hasSupported: false,
    };
    expect(Object.values(contactsGuideDoneByTask(none)).some(Boolean)).toBe(
      false,
    );
    expect(contactsGuideDoneByTask({ ...none, cashuBalance: 1 }).topup).toBe(
      true,
    );
    expect(contactsGuideDoneByTask({ ...none, hasPaid: true }).pay).toBe(true);
    expect(
      contactsGuideDoneByTask({ ...none, hasSentMessage: true }).message,
    ).toBe(true);
  });
});
