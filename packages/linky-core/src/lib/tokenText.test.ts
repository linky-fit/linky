import { tokenProofSecrets } from "@linky-fit/linkshu";
import { describe, expect, it, vi } from "vitest";
import {
  extractCashuTokenFromText,
  isStandaloneCashuTokenMessage,
  tokenProofsKey,
} from "./tokenText";

vi.mock(import("@linky-fit/linkshu"), async (importOriginal) => {
  const linkshu = await importOriginal();
  return {
    ...linkshu,
    tokenProofSecrets: vi.fn(linkshu.tokenProofSecrets),
  };
});

describe("extractCashuTokenFromText", () => {
  it("normalizes cashu.me legacy proof bundles into claimable tokens", () => {
    const bundle = JSON.stringify({
      id: "cashu-me-export",
      mint: "https://cashu.cz",
      unit: "sat",
      proofs: [
        [
          {
            amount: 2,
            C: "02dd3b2ff2dc98425b2d9095ab73d71bd03a0a2402c905b8320afc67ab5b08634a",
            id: "01ba87f253ad005f869fbd4828d14bb912c907c266202d34ff4cab9e761ce39104",
            secret:
              "fa3d7de4eec37277a345e14716e00803abca7740f638c5cda8f3f11cb2452080",
          },
          {
            amount: 3,
            C: "03a76110ee8a28d8cd62184d371161302ade073a7bd12dfe862aec7c36fa4d6731",
            id: "01ba87f253ad005f869fbd4828d14bb912c907c266202d34ff4cab9e761ce39104",
            secret:
              "5bd0339128d0001e17b469e3063dee386b6706289b05e4ed069cdf82e1ff295c",
          },
        ],
      ],
    });

    expect(extractCashuTokenFromText(bundle)).toMatch(/^cashuA/);
    expect(isStandaloneCashuTokenMessage(bundle)).toBe(true);
  });
});

describe("tokenProofsKey", () => {
  const token = JSON.stringify({
    mint: "https://mint.example",
    unit: "sat",
    proofs: [
      {
        id: "009a1f293253e41e",
        amount: 1,
        secret: "proof-secret",
        C: `02${"cd".repeat(32)}`,
      },
    ],
  });

  it.each([
    ["a token", token, "proof-secret", 1],
    ["a malformed v4 token", "cashuBbroken", null, 2],
    ["plain text", "cashuB is a prefix", null, 2],
    ["other JSON", '{"type":"image"}', null, 2],
  ])("remembers only tokens: %s", (_, text, key, decodes) => {
    vi.mocked(tokenProofSecrets).mockClear();
    expect([tokenProofsKey(text), tokenProofsKey(text)]).toEqual([key, key]);
    expect(tokenProofSecrets).toHaveBeenCalledTimes(decodes);
  });
});
