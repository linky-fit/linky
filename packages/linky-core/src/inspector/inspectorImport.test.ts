import { describe, expect, it } from "vitest";

import type { CollectedInspectorRow } from "./inspectorRows";
import { parseInspectorNdjson } from "./inspectorImport";

const row = (id: number): CollectedInspectorRow => ({
  id,
  client: id % 2 === 0 ? "tab-b" : "tab-a",
  at: 1_700_000_000_000 + id,
  channel: id % 2 === 0 ? "nostr.wire" : "nostr.operation",
  tag: `row-${id}`,
  summary: `summary ${id}`,
  links: { client: `client-${id}` },
  payload: { id },
});

describe("parseInspectorNdjson", () => {
  it("skips and counts malformed JSON and invalid rows", () => {
    const result = parseInspectorNdjson(
      [`{"broken"`, JSON.stringify({ ...row(1), client: 42 }), "  "].join("\n"),
    );

    expect(result.rows).toEqual([]);
    expect(result.skippedLineCount).toBe(2);
  });
});
