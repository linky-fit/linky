import { describe, expect, it, vi } from "vitest";
import { boundedMemo } from "./boundedMemo";

describe("boundedMemo", () => {
  it("computes each input once, and a rejected input every time without keeping it", () => {
    const compute = vi.fn((input: string) => (input === "bad" ? null : input));
    const memo = boundedMemo(compute, 10);

    for (let round = 0; round < 2; round += 1) {
      expect(memo("good")).toBe("good");
      expect(memo("bad")).toBeNull();
    }
    expect(compute.mock.calls.map(([input]) => input)).toEqual([
      "good",
      "bad",
      "bad",
    ]);
  });

  it("starts over once it holds `capacity` inputs", () => {
    const compute = vi.fn((input: string) => input.length);
    const memo = boundedMemo(compute, 2);

    memo("a");
    memo("bb");
    memo("ccc");
    memo("bb");

    expect(compute.mock.calls.map(([input]) => input)).toEqual([
      "a",
      "bb",
      "ccc",
      "bb",
    ]);
  });
});
