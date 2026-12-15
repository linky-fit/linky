import { describe, expect, it } from "vitest";
import { effectiveDefaultMintUrl } from "./mint";

describe("effectiveDefaultMintUrl", () => {
  it("never substitutes a production mint for a hidden choice", () => {
    expect(
      effectiveDefaultMintUrl("https://testnut.cashu.space", false),
    ).toBeNull();
    expect(effectiveDefaultMintUrl("https://testnut.cashu.space", true)).toBe(
      "https://testnut.cashu.space",
    );
    expect(effectiveDefaultMintUrl("https://kashu.me", false)).toBe(
      "https://kashu.me",
    );
  });

  it("leaves the default unset without a user choice", () => {
    expect(effectiveDefaultMintUrl(null, false)).toBeNull();
  });
});
