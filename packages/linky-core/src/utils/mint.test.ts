import { describe, expect, it } from "vitest";
import {
  effectiveDefaultMintUrl,
  GENERIC_MINT_ICON_DATA_URL,
  getNextMintIconUrl,
  isHiddenTestMint,
  isTestMintUrl,
} from "./mint";

describe("getNextMintIconUrl", () => {
  it("falls back to favicon before the generic placeholder", () => {
    expect(
      getNextMintIconUrl(
        "https://cdn.example/icon.png",
        "https://cashu.example",
      ),
    ).toBe("https://cashu.example/favicon.ico");
  });

  it("falls back to the generic placeholder after favicon fails", () => {
    expect(
      getNextMintIconUrl(
        "https://cashu.example/favicon.ico",
        "https://cashu.example",
      ),
    ).toBe(GENERIC_MINT_ICON_DATA_URL);
  });

  it("returns null when the generic placeholder already failed", () => {
    expect(getNextMintIconUrl(GENERIC_MINT_ICON_DATA_URL, null)).toBe(null);
  });
});

describe("isTestMintUrl", () => {
  it("identifies the offered test mint", () => {
    expect(isTestMintUrl("https://testnut.cashu.space/")).toBe(true);
  });

  it("does not flag production mints", () => {
    expect(isTestMintUrl("https://cashu.cz")).toBe(false);
  });
});

describe("isHiddenTestMint", () => {
  it("hides test mints only while they are not allowed", () => {
    expect(isHiddenTestMint("http://localhost:3338", false)).toBe(true);
    expect(isHiddenTestMint("http://localhost:3338", true)).toBe(false);
    expect(isHiddenTestMint("https://cashu.cz", false)).toBe(false);
    expect(isHiddenTestMint(null, false)).toBe(false);
  });
});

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
