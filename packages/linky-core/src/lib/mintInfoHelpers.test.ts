import { describe, expect, it } from "vitest";
import { repairStoredMintInfoRow } from "./mintInfoHelpers";

describe("repairStoredMintInfoRow", () => {
  const row = {
    feesJson: '{"ppk":100,"raw":null}',
    id: "row-1",
    infoJson: JSON.stringify({ name: "x".repeat(2000) }),
    lastCheckedAtSec: 1_757_900_000,
    url: "https://cashu.example",
  };

  it("drops a blob cut at 1000 characters and clears the check time", () => {
    const truncated = { ...row, infoJson: row.infoJson.slice(0, 1000) };

    expect(repairStoredMintInfoRow(truncated)).toEqual({
      ...truncated,
      infoJson: null,
      lastCheckedAtSec: null,
    });
  });
});
