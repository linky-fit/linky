import { describe, expect, it } from "vitest";
import { redactCell, redactHistoryRow, SECRET_CELL } from "../diagnostics";
const NSEC = "nsec1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq";
const PROOF =
  "407915bc212be61a77e3e6d2aeb4c727980bda51cd06a6afc29e2861768a7837";
describe("redactCell", () => {
  it("shows secret columns as a marker without value, length or presence", () => {
    const cols =
      "nostrIdentity.nsec cashuProof.secret cashuProof.c cashuProof.dleq cashuOperation.tokenText cashuOperation.quoteId cashuToken.token cashuToken.rawToken _evolu_appOwner.secret _evolu_anything.name futureTable.writeKey futureTable.mnemonic".split(
        " ",
      );
    for (const pair of cols) {
      const [t = "", c = ""] = pair.split(".");
      for (const v of [NSEC, null, new Uint8Array(32)])
        expect(redactCell(t, c, v)).toBe(SECRET_CELL);
    }
  });
  it("replaces other strings and blobs with their type and length", () => {
    for (const [t, c, v, want] of [
      ["message", "content", "hello there", { s: 11 }],
      ["contact", "name", "Alice", { s: 5 }],
      ["setting", "value", "offer", { s: 5 }],
      ["message", "content", new Uint8Array(7), { b: 7 }],
    ] as const)
      expect(redactCell(t, c, v)).toEqual(want);
  });
});
describe("redactHistoryRow", () => {
  const bytes = (n: number) => new Uint8Array(16).fill(n);
  it("keeps no secret of any history row in its output", () => {
    const secrets = [
      ["nostrIdentity", "nsec", NSEC],
      ["cashuProof", "secret", PROOF],
      ["cashuProof", "c", PROOF],
      ["cashuOperation", "tokenText", `cashuB${PROOF}`],
      ["_evolu_appOwner", "secret", PROOF],
    ] as const;
    for (const [table, column, value] of secrets) {
      const row = redactHistoryRow({
        ownerId: bytes(1),
        table,
        id: bytes(2),
        column,
        timestamp: new Uint8Array(16),
        value,
      });
      expect(row.value).toBe(SECRET_CELL);
      expect(JSON.stringify(row)).not.toContain(value);
    }
  });
});
