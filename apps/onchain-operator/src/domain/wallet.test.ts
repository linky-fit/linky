import { describe, expect, it } from "vitest";
import { testMint, tokenOf } from "../services/testing/fakes";
import { parseReceiveToken } from "./wallet";

describe("parseReceiveToken", () => {
  it("previews the same token that will be received", () => {
    const token = tokenOf(32);
    expect(parseReceiveToken(` cashu:${token} `)).toEqual({
      token,
      mint: testMint,
      amount: 32,
    });
  });

  it("does not count another unit as sats", () => {
    expect(parseReceiveToken(tokenOf(32, "usd"))).toBeNull();
  });

  it("rejects malformed tokens", () => {
    expect(parseReceiveToken("cashuBbroken")).toBeNull();
  });
});
