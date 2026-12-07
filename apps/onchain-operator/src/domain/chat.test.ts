import { describe, expect, it } from "vitest";
import { nut18Payload, testMint, tokenOf } from "../services/testing/fakes";
import { messageContent } from "./chat";

describe("messageContent", () => {
  it("tells ecash from text and keeps the mint, unit and request id", () => {
    expect(messageContent("hello")).toEqual({ _tag: "text", text: "hello" });
    expect(messageContent(nut18Payload("transfer-1", 500))).toEqual({
      _tag: "ecash",
      amount: 500,
      mint: testMint,
      unit: "sat",
      requestId: "transfer-1",
    });
    expect(messageContent(tokenOf(64))).toEqual({
      _tag: "ecash",
      amount: 64,
      mint: testMint,
      unit: "sat",
      requestId: null,
    });
  });
});
