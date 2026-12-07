import { describe, expect, it } from "vitest";

import { parseInspectorNdjson } from "./inspectorImport";
import type { CollectedInspectorRow, InspectorRow } from "./inspectorRows";
import { serializeInspectorLogsNdjson } from "./persistentInspectorLogBuffer";

const NOW = 1_800_000_000_000;

const row = (at: number, tag: string): InspectorRow => ({
  at,
  channel: "nostr.operation",
  tag,
  summary: tag,
  links: {},
  payload: { tag },
});

const collectedRow = (id: number, at: number): CollectedInspectorRow => ({
  ...row(at, `row-${id}`),
  client: "tab-a",
  id,
});

describe("persistent inspector log buffer", () => {
  it("serializes ordered, newline-terminated ndjson that imports cleanly", () => {
    const rows = [collectedRow(2, NOW + 1), collectedRow(1, NOW)];
    const ndjson = serializeInspectorLogsNdjson(rows);
    const imported = parseInspectorNdjson(ndjson);

    expect(ndjson.endsWith("\n")).toBe(true);
    expect(imported.skippedLineCount).toBe(0);
    expect(imported.truncatedRowCount).toBe(0);
    expect(imported.rows).toEqual([rows[1], rows[0]]);
  });
});
