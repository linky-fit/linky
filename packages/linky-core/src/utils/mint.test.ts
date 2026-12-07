import { describe, expect, it } from "vitest";
import { effectiveDefaultMintUrl } from "./mint";

describe("effectiveDefaultMintUrl", () => {
  it("falls back to the first production mint for a hidden test mint", () => {
    const main = "https://cashu.cz";
    expect(
      effectiveDefaultMintUrl("https://testnut.cashu.space", false, main),
    ).toBe("https://cashu.cz");
    expect(
      effectiveDefaultMintUrl("https://testnut.cashu.space", true, main),
    ).toBe("https://testnut.cashu.space");
    expect(effectiveDefaultMintUrl("https://kashu.me", false, main)).toBe(
      "https://kashu.me",
    );
  });

  it("keeps an unset default unless the build's main mint is hidden", () => {
    expect(effectiveDefaultMintUrl(null, false, "https://cashu.cz")).toBeNull();

    const development = "http://localhost:3338";
    expect(effectiveDefaultMintUrl(null, true, development)).toBeNull();
    expect(effectiveDefaultMintUrl(null, false, development)).toBe(
      "https://cashu.cz",
    );
  });
});
