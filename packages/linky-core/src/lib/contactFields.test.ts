import { describe, expect, it } from "vitest";
import { toContactTextFields } from "./contactFields";

describe("contact field conversion", () => {
  it("converts imported and migrated contact fields consistently", () => {
    expect(
      toContactTextFields({
        name: " Alice ",
        npub: " npub1example ",
        lnAddress: " alice@example.com ",
        groupName: " friends ",
        groupNamesJson: ' ["friends"] ',
      }),
    ).toEqual({
      name: "Alice",
      npub: "npub1example",
      lnAddress: "alice@example.com",
      groupName: "friends",
      groupNamesJson: '["friends"]',
    });
    expect(toContactTextFields({})).toEqual({
      name: null,
      npub: null,
      lnAddress: null,
      groupName: null,
      groupNamesJson: null,
    });
  });
});
