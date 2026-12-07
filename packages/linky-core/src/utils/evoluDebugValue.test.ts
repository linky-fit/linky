import { describe, expect, it } from "vitest";
import { formatEvoluDebugValue } from "./evoluDebugValue";

const secrets = [
  ["nostrIdentity", "nsec", "nsec1auditsecretkeymaterial"],
  ["cashuProof", "secret", "proof-spending-secret"],
  ["nostrMessage", "content", "cashuBmessage-token"],
  ["futureTable", "mnemonic", "future mnemonic secret"],
] as const;

describe("Evolu debug values", () => {
  it.each(secrets)("redacts %s.%s", (table, column, value) => {
    expect(formatEvoluDebugValue(table, column, value)).toBe("[redacted]");
  });
});
