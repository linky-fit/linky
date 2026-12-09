import { describe, expect, it } from "vitest";
import {
  isSecretColumn,
  redactCell,
  redactHistoryRow,
  SECRET_CELL,
} from "./evoluDump";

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

  it("keeps ids, foreign keys, timestamps, enums, numbers and booleans", () => {
    expect(redactCell("message", "id", "msg-1")).toBe("msg-1");
    expect(redactCell("message", "conversationId", "conv-1")).toBe("conv-1");
    expect(redactCell("message", "status", "pending")).toBe("pending");
    expect(redactCell("message", "createdAt", "2026-12-09T10:00:00.000Z")).toBe(
      "2026-12-09T10:00:00.000Z",
    );
    expect(redactCell("cashuProof", "amount", 64)).toBe(64);
    expect(redactCell("cashuProof", "keysetId", "00ad268c4d1f5826")).toBe(
      "00ad268c4d1f5826",
    );
    expect(redactCell("contact", "nameSetByUser", 1)).toBe(1);
    expect(redactCell("shardPointer", "isDeleted", true)).toBe(true);
    expect(redactCell("message", "replyToId", null)).toBeNull();
  });

  it("replaces other strings and blobs with their type and length", () => {
    expect(redactCell("message", "content", "hello there")).toEqual({ s: 11 });
    expect(redactCell("contact", "name", "Alice")).toEqual({ s: 5 });
    expect(redactCell("setting", "value", "offer")).toEqual({ s: 5 });
    expect(redactCell("message", "content", new Uint8Array(7))).toEqual({
      b: 7,
    });
  });

  it("never treats the row id of a local-only table as secret", () => {
    expect(isSecretColumn("_evolu_appOwner", "id")).toBe(false);
  });
});

describe("redactHistoryRow", () => {
  const bytes = (fill: number) => new Uint8Array(16).fill(fill);

  it("decodes owner, id and timestamp and redacts the value by its column", () => {
    const row = redactHistoryRow({
      ownerId: bytes(1),
      table: "nostrIdentity",
      id: bytes(2),
      column: "nsec",
      timestamp: new Uint8Array(16),
      value: NSEC,
    });
    expect(row.value).toBe(SECRET_CELL);
    expect(row.table).toBe("nostrIdentity");
    expect(row.column).toBe("nsec");
    expect(typeof row.owner).toBe("string");
    expect(typeof row.id).toBe("string");
    expect(row.timestamp).toBe("1970-01-01T00:00:00.000Z#0");
    expect(JSON.stringify(row)).not.toContain(NSEC);
  });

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

  it("keeps a message's status and only the length of its content", () => {
    const base = {
      ownerId: bytes(1),
      table: "message",
      id: bytes(2),
      timestamp: new Uint8Array(16),
    };
    expect(
      redactHistoryRow({ ...base, column: "status", value: "sent" }).value,
    ).toBe("sent");
    expect(
      redactHistoryRow({ ...base, column: "content", value: "hi" }).value,
    ).toEqual({ s: 2 });
  });
});
