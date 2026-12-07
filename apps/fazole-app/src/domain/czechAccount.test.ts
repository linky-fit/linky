import { Result } from "effect";
import { describe, expect, it } from "vitest";
import {
  czechAccountToIban,
  formatCzechAccount,
  ibanToCzechAccount,
  parseCzechAccount,
} from "./czechAccount";

const reasonOf = (result: ReturnType<typeof parseCzechAccount>) =>
  Result.isFailure(result) ? result.failure.reason : null;

describe("parseCzechAccount", () => {
  it.each([
    ["19-2000145399/0800", "CZ6508000000192000145399"],
    ["1265098001/5500", "CZ5855000000001265098001"],
    [" 19 - 2000 145 399 / 0800 ", "CZ6508000000192000145399"],
  ])("converts %s to IBAN", (input, iban) => {
    const account = Result.getOrThrow(parseCzechAccount(input));
    expect(czechAccountToIban(account)).toBe(iban);
  });

  it.each([
    ["2000145399", "invalidFormat"],
    ["19-2000145398/0800", "invalidChecksum"],
    ["19-2000145399/0801", "unknownBank"],
  ])("rejects %s as %s", (input, reason) => {
    expect(reasonOf(parseCzechAccount(input))).toBe(reason);
  });
});

describe("ibanToCzechAccount", () => {
  it("round-trips an account", () => {
    const account = Result.getOrThrow(
      ibanToCzechAccount("cz65 0800 0000 1920 0014 5399"),
    );
    expect(account).toEqual({
      prefix: "000019",
      number: "2000145399",
      bankCode: "0800",
    });
    expect(formatCzechAccount(account)).toBe("19-2000145399/0800");
  });

  it.each([
    ["SK3112000000198742637541", "invalidFormat"],
    ["CZ6608000000192000145399", "invalidChecksum"],
  ])("rejects %s as %s", (iban, reason) => {
    expect(reasonOf(ibanToCzechAccount(iban))).toBe(reason);
  });
});
