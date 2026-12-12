import { describe, expect, it } from "vitest";
import { decodeLocale } from "./decodeLocale";
import { translations } from "./index";

describe("i18n translations", () => {
  it("decodes every locale with complete key parity and non-empty strings", () => {
    const enKeys = Object.keys(translations.en);
    for (const locale of Object.values(translations)) {
      expect(Object.keys(locale)).toEqual(enKeys);
      for (const value of Object.values(locale)) {
        expect(value.length).toBeGreaterThan(0);
      }
    }
  });

  it("throws when a packed locale has a mismatched entry count", () => {
    expect(() => decodeLocale("only-one-entry")).toThrow(/mismatch/i);
  });
});
