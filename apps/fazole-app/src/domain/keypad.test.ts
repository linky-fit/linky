import { describe, expect, it } from "vitest";
import { keypadAmount, type KeypadKey, pressKeypadKey } from "./keypad";

const type = (keys: ReadonlyArray<KeypadKey>) =>
  keys.reduce((input, key) => pressKeypadKey(input, key), "");

describe("pressKeypadKey", () => {
  it.each<[ReadonlyArray<KeypadKey>, string, number]>([
    [["1", "2", "5"], "125", 12500],
    [["1", ".", "2", "5", "9"], "1,25", 125],
    [["1", "2", "⌫"], "1", 100],
  ])("%j gives %s", (keys, input, amount) => {
    expect(type(keys)).toBe(input);
    expect(keypadAmount(type(keys))).toBe(amount);
  });

  it("stops at 1 000 000 Kč", () => {
    expect(type(["1", "0", "0", "0", "0", "0", "0", "1"])).toBe("1000000");
    expect(type(["1", "0", "0", "0", "0", "0", "0", ".", "5"])).toBe(
      "1000000,",
    );
  });
});
