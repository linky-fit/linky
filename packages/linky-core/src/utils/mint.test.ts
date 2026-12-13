import { describe, expect, it } from "vitest";
import { effectiveDefaultMintUrl as eff } from "../utils";
const MAIN = "https://cashu.cz";
const TEST = "https://testnut.cashu.space";
const DEV = "http://localhost:3338";
describe("effectiveDefaultMintUrl", () => {
  it("falls back to the first production mint for a hidden test mint", () => {
    for (const [def, allow, want] of [
      [TEST, false, MAIN],
      [TEST, true, TEST],
      ["https://kashu.me", false, "https://kashu.me"],
    ] as const)
      expect(eff(def, allow, MAIN)).toBe(want);
  });
  it("keeps an unset default unless the build's main mint is hidden", () => {
    for (const [allow, main, want] of [
      [false, MAIN, null],
      [true, DEV, null],
      [false, DEV, MAIN],
    ] as const)
      expect(eff(null, allow, main)).toBe(want);
  });
});
