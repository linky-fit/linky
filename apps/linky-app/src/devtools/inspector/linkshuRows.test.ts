import {
  OperationChanged,
  OperationFailed,
  OperationId,
  OperationSucceeded,
  QuoteId,
  QuoteStateChanged,
  parseMintUrl,
} from "@linky-fit/linkshu";
import { describe, expect, it } from "vitest";
import {
  isInspectorChannel,
  parseInspectorRow,
} from "@linky-fit/linky-core/inspector/inspectorRows";
import { linkshuEventToRow } from "@linky-fit/linky-core/inspector/linkshuRows";

const mint = (() => {
  const parsed = parseMintUrl("https://mint.example.com");
  if (parsed === null) throw new Error("fixture mint url invalid");
  return parsed;
})();

describe("linkshuEventToRow", () => {
  it("lifts correlating ids out of operation params and results", () => {
    const row = linkshuEventToRow(
      new OperationSucceeded({
        name: "receive.receive",
        params: { tokenText: "cashuB…" },
        result: { operationId: "op-1", quoteId: "quote-1" },
      }),
      1_000,
    );

    expect(row.channel).toBe("cashu");
    expect(row.tag).toBe("receive.receive");
    expect(row.links).toEqual({ operation: ["op-1"], quote: ["quote-1"] });
  });

  it("names the failure in the summary", () => {
    const row = linkshuEventToRow(
      new OperationFailed({
        name: "melt.pay",
        params: { operationId: "op-2" },
        error: { _tag: "MintUnreachable" },
      }),
      1_000,
    );

    expect(row.summary).toBe("melt.pay — failed: MintUnreachable");
    expect(row.links).toEqual({ operation: ["op-2"] });
  });

  it("produces rows the inspector pipeline accepts unchanged", () => {
    const rows = [
      linkshuEventToRow(
        new OperationChanged({
          operationId: OperationId.make("op-3"),
          kind: "send",
          from: "pending",
          to: "issued",
          reason: "markIssued",
        }),
        1_000,
      ),
      linkshuEventToRow(
        new QuoteStateChanged({
          flow: "topup",
          quoteId: QuoteId.make("quote-2"),
          mint,
          state: "PAID",
        }),
        2_000,
      ),
    ];

    for (const row of rows) {
      expect(isInspectorChannel(row.channel)).toBe(true);
      expect(parseInspectorRow(JSON.parse(JSON.stringify(row)))).toEqual(row);
    }
  });
});

it("correlates bulk reclaim inputs with mint attempts and their send operations", () => {
  const row = linkshuEventToRow(
    new OperationSucceeded({
      name: "tokens.reclaimMint",
      params: {
        proofIds: ["proof-1", "proof-2"],
        operations: [{ operationId: "send-1" }],
      },
      result: 12,
    }),
    1000,
  );
  expect(row.links).toEqual({
    proof: ["proof-1", "proof-2"],
    operation: ["send-1"],
  });
  expect(parseInspectorRow(JSON.parse(JSON.stringify(row)))).toEqual(row);
});
