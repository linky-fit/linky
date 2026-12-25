import { describe, expect, it } from "vitest";
import { chatRows, type ChatMessage } from "./chat";
import { operatorTransferOf } from "./testing/transfers";

// Noon, so a minute either way stays on the same local day.
const noon = new Date(2026, 11, 24, 12).getTime() / 1000;

const message = (
  id: string,
  createdAtSec: number,
  direction: ChatMessage["direction"] = "in",
): ChatMessage => ({
  id,
  direction,
  text: id,
  createdAtSec,
  status: "sent",
});

const layoutOf = (rows: ReturnType<typeof chatRows>) =>
  rows.map((row) => [row.startsDay, row.groupPosition, row.showTime]);

describe("chatRows", () => {
  it("runs a side's messages together as Linky does, showing the time once a minute", () => {
    const rows = chatRows(
      [
        message("a", noon),
        message("b", noon + 10),
        message("c", noon + 90),
        message("d", noon + 100, "out"),
      ],
      [],
    );
    expect(layoutOf(rows)).toEqual([
      [true, "first", false],
      [false, "middle", true],
      [false, "last", true],
      [false, "single", true],
    ]);
  });

  it("ends a run at a transfer and starts a day after midnight", () => {
    const rows = chatRows(
      [
        message("a", noon),
        message("b", noon + 20),
        message("c", noon + 86_400),
      ],
      [operatorTransferOf({ status: null, createdAtSec: noon + 10 })],
    );
    expect(rows.map((row) => row._tag)).toEqual([
      "message",
      "transfer",
      "message",
      "message",
    ]);
    expect(layoutOf(rows)).toEqual([
      [true, "single", true],
      [false, "single", true],
      [false, "single", true],
      [true, "single", true],
    ]);
  });
});
