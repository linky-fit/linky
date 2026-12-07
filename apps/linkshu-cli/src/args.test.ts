import { describe, expect, it } from "bun:test";
import { parseArgs } from "./args";

describe("parseArgs", () => {
  it("keeps a token that happens to contain = intact", () => {
    expect(parseArgs(["receive", "cashuBaa=="]).operands).toEqual([
      "cashuBaa==",
    ]);
  });
});
