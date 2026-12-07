import { describe, expect, it } from "vitest";
import { extractUniqueClaimTokens } from "./npubCashClaimResponse";

describe("extractUniqueClaimTokens", () => {
  it("dedupes the legacy single-token field against the tokens array", () => {
    expect(
      extractUniqueClaimTokens({
        error: false,
        data: {
          token: "cashuA123",
          tokens: ["cashuA123"],
        },
      }),
    ).toEqual(["cashuA123"]);
  });

  it("returns no tokens for error responses", () => {
    expect(
      extractUniqueClaimTokens({
        error: true,
        message: "No proofs to claim",
      }),
    ).toEqual([]);
  });
});
