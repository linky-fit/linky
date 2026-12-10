import { describe, expect, it } from "vitest";
import { isValidIban, parseDomesticBankAccount } from "./bankAccount";

describe("bankAccount", () => {
  it("validates IBAN check digits", () => {
    expect(isValidIban("CZ6508000000192000145399")).toBe(true);
    expect(isValidIban("cz65 0800 0000 1920 0014 5399")).toBe(true);
    expect(isValidIban("SK9611000000002918599669")).toBe(true);
    expect(isValidIban("CZ6608000000192000145399")).toBe(false);
    expect(isValidIban("CZ65")).toBe(false);
  });

  it("converts domestic accounts back to IBAN with mod-11 checks", () => {
    expect(parseDomesticBankAccount("19-2000145399/0800", "CZ")).toBe(
      "CZ6508000000192000145399",
    );
    expect(parseDomesticBankAccount("2918599669/1100", "SK")).toBe(
      "SK9611000000002918599669",
    );
    expect(parseDomesticBankAccount("1234/0800", "CZ")).toBeNull();
    expect(parseDomesticBankAccount("18-2000145399/0800", "CZ")).toBeNull();
    expect(parseDomesticBankAccount("2000145399/800", "CZ")).toBeNull();
  });
});
