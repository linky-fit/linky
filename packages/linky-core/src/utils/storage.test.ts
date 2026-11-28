import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { describe, expect, it } from "vitest";
import { DECIMAL_AMOUNT_INPUT_STORAGE_KEY } from "./constants";
import { getInitialDecimalAmountInputEnabled } from "./storage";

const memoryKv = (): KeyValueStorage => {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
};

describe("getInitialDecimalAmountInputEnabled", () => {
  it("is on until the user turns it off", () => {
    const kv = memoryKv();
    expect(getInitialDecimalAmountInputEnabled(kv)).toBe(true);
    kv.setItem(DECIMAL_AMOUNT_INPUT_STORAGE_KEY, "1");
    expect(getInitialDecimalAmountInputEnabled(kv)).toBe(true);
  });

  it("stays off after an explicit off", () => {
    const kv = memoryKv();
    kv.setItem(DECIMAL_AMOUNT_INPUT_STORAGE_KEY, "0");
    expect(getInitialDecimalAmountInputEnabled(kv)).toBe(false);
  });
});
