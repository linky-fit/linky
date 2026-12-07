import { describe, expect, it } from "vitest";
import {
  getContactGroups,
  normalizeContactGroups,
  serializeContactGroups,
} from "./contactGroups";

describe("contact groups", () => {
  it("reads legacy single-group contacts", () => {
    expect(getContactGroups({ groupName: " Rodina " })).toEqual(["Rodina"]);
  });

  it("round-trips normalized groups", () => {
    const groups = normalizeContactGroups([" Rodina ", "Práce", "rodina"]);
    expect(serializeContactGroups(groups)).toBe('["Rodina","Práce"]');
  });
});
