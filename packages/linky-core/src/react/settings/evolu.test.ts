import { describe, expect, it } from "vitest";
import { historyRowsOfOwners, type EvoluHistoryRow } from "./evolu";

const row = (ownerId: string, table: string): EvoluHistoryRow => ({
  ownerId,
  table,
  column: "name",
  id: "id",
  value: "x",
  timestamp: "",
});

describe("historyRowsOfOwners", () => {
  it("keeps the rows of the synced owners, whichever base64 alphabet names them", () => {
    const rows = [row("ab+/", "contact"), row("zz", "message")];
    expect(historyRowsOfOwners(rows, ["ab-_"])).toEqual([rows[0]]);
    expect(historyRowsOfOwners(rows, ["ab+/"])).toEqual([rows[0]]);
  });

  it("shows nothing before the device syncs any owner", () => {
    expect(historyRowsOfOwners([row("ab+/", "contact")], [])).toEqual([]);
  });
});
