import * as Evolu from "@linky-fit/linky-core/react/settings/evolu";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { press } from "../../test/dom";
import { render, settle } from "../../test/render";
import {
  EvoluCurrentDataScreen,
  EvoluHistoryDataScreen,
} from "./EvoluDataScreens";

vi.mock("@linky-fit/linky-core/react/settings/evolu", async (orig) => ({
  ...(await orig<typeof Evolu>()),
  loadEvoluCurrentData: vi.fn(),
  loadEvoluHistoryData: vi.fn(),
  useLinkyEvolu: () => ({}),
}));
vi.mock("@linky-fit/linky-core/react/settings/useEvoluSettings", () => ({
  useEvoluSettings: () => ({
    evoluShards: [],
    requestRotateShard: vi.fn(),
    rotatingShardScope: null,
  }),
}));
vi.mock("@linky-fit/linky-core/react/useLinksync", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linky-core/react/useLinksync")>()),
  useSyncOwnerIds: () => ["owner"],
}));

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

const history = secrets.map(([table, column, value], i) => ({
  table,
  column,
  value,
  id: `row-${i}`,
  timestamp: "2026-09-16",
  ownerId: "owner",
}));
const currentFields = secrets.map(([table, , secret], i) => ({
  table,
  rowId: `row-${secrets.slice(0, i).filter(([t]) => t === table).length}`,
  secret,
}));
const cells = (el: Element) => [...el.querySelectorAll('[role="cell"]')];
const valCell = (
  tbl: Element | null,
  id: string,
  idC: number,
  valC: number,
) => {
  const row = [...(tbl?.querySelectorAll('[role="row"]') ?? [])].find(
    (r) => cells(r)[idC]?.textContent === id,
  );
  return row ? (cells(row)[valC] ?? null) : null;
};
const expectRedacted = (cell: Element | null, secret: string) => {
  expect(cell?.textContent).toBe("[redacted]");
  const titles = [...(cell?.querySelectorAll("[title]") ?? [])].map((e) =>
    e.getAttribute("title"),
  );
  expect(titles).toEqual(["[redacted]"]);
  expect(titles.join()).not.toContain(secret);
};
const expectClean = (el: HTMLElement) => {
  const titles = [...el.querySelectorAll("[title]")]
    .map((e) => e.getAttribute("title"))
    .join("\n");
  for (const [, , s] of secrets) {
    expect(el.textContent).not.toContain(s);
    expect(titles).not.toContain(s);
    const p = s.slice(0, 20);
    expect(el.outerHTML).not.toContain(p);
    expect(el.outerHTML).not.toContain(
      p.replaceAll("&", "&amp;").replaceAll('"', "&quot;"),
    );
  }
  expect(el.textContent).toContain("[redacted]");
};

beforeEach(() => {
  const data: Awaited<ReturnType<typeof Evolu.loadEvoluCurrentData>> = {};
  for (const [table, col, val] of secrets) {
    const rows = (data[table] ??= []);
    rows.push({
      id: `row-${rows.length}`,
      ownerId: "owner",
      [col]: val,
      amount: 42,
    });
  }
  vi.mocked(Evolu.loadEvoluCurrentData).mockResolvedValue(data);
  vi.mocked(Evolu.loadEvoluHistoryData).mockResolvedValue(history);
});

describe("the Evolu data screens", () => {
  it("redact each current value in the collapsed preview and once the tables are expanded", async () => {
    const el = await render(<EvoluCurrentDataScreen />);
    await settle();
    const tbl = (t: string) =>
      el.querySelector(`[role="table"][aria-label="${t}"]`);
    for (const { table, rowId, secret } of currentFields) {
      const cell = valCell(tbl(table), rowId, 0, 2);
      if (Number(rowId.slice(4)) < 2) expectRedacted(cell, secret);
      else expect(cell).toBeNull();
    }
    expectClean(el);
    for (const btn of el.querySelectorAll<HTMLElement>("button"))
      await press(btn);
    for (const { table, rowId, secret } of currentFields)
      expectRedacted(valCell(tbl(table), rowId, 0, 2), secret);
    expectClean(el);
    expect(el.textContent).toContain("42");
  });

  it("redact each history value, its tooltip included", async () => {
    const el = await render(<EvoluHistoryDataScreen />);
    await settle();
    const tbl = el.querySelector('[role="table"]');
    for (const { id, value } of history)
      expectRedacted(valCell(tbl, id, 2, 3), value);
    expectClean(el);
  });
});
