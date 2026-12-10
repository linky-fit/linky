import { describe, expect, it } from "vitest";
import { redactCell, redactHistoryRow, SECRET_CELL } from "./evoluDump";

const NSEC = "nsec1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq";
const PROOF_SECRET =
  "407915bc212be61a77e3e6d2aeb4c727980bda51cd06a6afc29e2861768a7837";

describe("redactCell", () => {
  it("shows secret columns as a marker without value, length or presence", () => {
    for (const [table, column] of [
      ["nostrIdentity", "nsec"],
      ["cashuProof", "secret"],
      ["cashuProof", "c"],
      ["cashuProof", "dleq"],
      ["cashuOperation", "tokenText"],
      ["cashuOperation", "quoteId"],
      ["cashuToken", "token"],
      ["cashuToken", "rawToken"],
      ["_evolu_appOwner", "secret"],
      ["_evolu_anything", "name"],
      ["futureTable", "writeKey"],
      ["futureTable", "mnemonic"],
    ] as const) {
      expect(redactCell(table, column, NSEC)).toBe(SECRET_CELL);
      expect(redactCell(table, column, null)).toBe(SECRET_CELL);
      expect(redactCell(table, column, new Uint8Array(32))).toBe(SECRET_CELL);
    }
  });

  it("replaces other strings and blobs with their type and length", () => {
    expect(redactCell("message", "content", "hello there")).toEqual({ s: 11 });
    expect(redactCell("contact", "name", "Alice")).toEqual({ s: 5 });
    expect(redactCell("setting", "value", "offer")).toEqual({ s: 5 });
    expect(redactCell("message", "content", new Uint8Array(7))).toEqual({
      b: 7,
    });
  });
});

describe("redactHistoryRow", () => {
  const bytes = (fill: number) => new Uint8Array(16).fill(fill);

  it("keeps no secret of any history row in its output", () => {
    const secrets = [
      ["nostrIdentity", "nsec", NSEC],
      ["cashuProof", "secret", PROOF_SECRET],
      ["cashuProof", "c", PROOF_SECRET],
      ["cashuOperation", "tokenText", `cashuB${PROOF_SECRET}`],
      ["_evolu_appOwner", "secret", PROOF_SECRET],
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
