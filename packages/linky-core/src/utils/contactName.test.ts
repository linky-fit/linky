import { describe, expect, it } from "vitest";
import { getContactName } from "./contactName";

const alice = "npub1gcxzte5zlkncx26j68ez60fzkvtkm9e0vrwdcvsjakxf9mu9qewqlfnj5z";

describe("remote profile names", () => {
  it("sanitizes legacy remote rows while preserving local overrides", () => {
    expect(getContactName({ name: "Ali\u202ece", npub: alice })).toBe("Alice");
    expect(
      getContactName({ name: "My\u200b label", npub: alice, nameSetByUser: 1 }),
    ).toBe("My\u200b label");
  });
});
