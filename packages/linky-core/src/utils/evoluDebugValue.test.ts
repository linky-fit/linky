import { describe, expect, it } from "vitest";
import { formatEvoluDebugValue } from "./evoluDebugValue";

const secrets = [
  ["nostrIdentity", "nsec", "nsec1auditsecretkeymaterial"],
  ["cashuProof", "secret", "proof-spending-secret"],
  ["cashuProof", "c", "proof-signature-point"],
  ["cashuProof", "dleq", '{"r":"proof-blinding-secret"}'],
  ["cashuToken", "token", "cashuBspendable-token"],
  ["cashuToken", "rawToken", "cashuAlegacy-token"],
  ["cashuToken", "originalTokenText", "cashuAoriginal-token"],
  ["cashuOperation", "tokenText", "cashuBoperation-token"],
  ["cashuOperation", "error", "error containing a secret"],
  ["nostrMessage", "content", "cashuBmessage-token"],
  ["nostrMessage", "originalContent", "seed in original message"],
  ["nostrMessage", "replyToContent", "seed in quoted message"],
  ["transaction", "detailsJson", '{"token":"cashuBtransaction-token"}'],
  ["ownerMeta", "value", "owner metadata secret"],
  ["futureTable", "mnemonic", "future mnemonic secret"],
] as const;

describe("Evolu debug values", () => {
  it.each(secrets)("redacts %s.%s", (table, column, value) => {
    expect(formatEvoluDebugValue(table, column, value)).toBe("[redacted]");
  });

  it("shows the columns that hold no secret, objects as JSON", () => {
    expect(formatEvoluDebugValue("cashuProof", "amount", 42)).toBe("42");
    expect(formatEvoluDebugValue("contact", "id", "row-1")).toBe("row-1");
    expect(formatEvoluDebugValue("ownerMeta", "scope", { a: 1 })).toBe(
      '{"a":1}',
    );
    expect(formatEvoluDebugValue("transaction", "fee", null)).toBe("");
  });
});
