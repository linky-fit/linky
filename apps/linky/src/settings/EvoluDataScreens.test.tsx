import {
  loadEvoluCurrentData,
  loadEvoluHistoryData,
} from "@linky-fit/linky-core/react/settings/evolu";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { press } from "../../test/dom";
import { render, settle } from "../../test/render";
import {
  EvoluCurrentDataScreen,
  EvoluHistoryDataScreen,
} from "./EvoluDataScreens";

vi.mock(
  "@linky-fit/linky-core/react/settings/evolu",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/react/settings/evolu")
    >()),
    loadEvoluCurrentData: vi.fn(),
    loadEvoluHistoryData: vi.fn(),
    useLinkyEvolu: () => ({}),
  }),
);
vi.mock("@linky-fit/linky-core/react/settings/useEvoluSettings", () => ({
  useEvoluSettings: () => ({
    evoluShards: [],
    requestRotateShard: vi.fn(),
    rotatingShardScope: null,
  }),
}));
vi.mock("@linky-fit/linky-core/react/useLinksync", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@linky-fit/linky-core/react/useLinksync")
  >()),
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

const history = secrets.map(([table, column, value], index) => ({
  table,
  column,
  value,
  id: `row-${index}`,
  timestamp: "2026-09-16",
  ownerId: "owner",
}));

/** The fixture fields of the current-data tables, each by its table and the id of its row there. */
const currentFields = secrets.map(([table, , secret], index) => ({
  table,
  rowId: `row-${secrets.slice(0, index).filter(([other]) => other === table).length}`,
  secret,
}));

const cellsOf = (row: Element) => [...row.querySelectorAll('[role="cell"]')];

/** The value cell of the row whose id cell reads `rowId`, or null while that row is not shown. */
const valueCell = (
  table: Element | null,
  rowId: string,
  { idColumn, valueColumn }: { idColumn: number; valueColumn: number },
) => {
  const row = [...(table?.querySelectorAll('[role="row"]') ?? [])].find(
    (candidate) => cellsOf(candidate)[idColumn]?.textContent === rowId,
  );
  return row === undefined ? null : (cellsOf(row)[valueColumn] ?? null);
};

/** A field's cell shows the redaction as its text and as every tooltip in it, which `getAttribute` reads decoded. */
const expectRedactedCell = (cell: Element | null, secret: string) => {
  expect(cell?.textContent).toBe("[redacted]");
  const titles = [...(cell?.querySelectorAll("[title]") ?? [])].map((element) =>
    element.getAttribute("title"),
  );
  expect(titles).toEqual(["[redacted]"]);
  expect(titles.join()).not.toContain(secret);
};

/** An attribute value as `outerHTML` serializes it. */
const escapeAttribute = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

/** No secret in the page's text, its tooltips or anywhere in its markup, such as an `aria-label`. */
const expectNoSecretAnywhere = (container: HTMLElement) => {
  const titles = [...container.querySelectorAll("[title]")]
    .map((element) => element.getAttribute("title"))
    .join("\n");
  for (const [, , secret] of secrets) {
    expect(container.textContent).not.toContain(secret);
    expect(titles).not.toContain(secret);
    const prefix = secret.slice(0, 20);
    expect(container.outerHTML).not.toContain(prefix);
    expect(container.outerHTML).not.toContain(escapeAttribute(prefix));
  }
  expect(container.textContent).toContain("[redacted]");
};

const currentTable = (container: HTMLElement, table: string) =>
  container.querySelector(`[role="table"][aria-label="${table}"]`);

const CURRENT = { idColumn: 0, valueColumn: 2 };
const HISTORY = { idColumn: 2, valueColumn: 3 };
const PREVIEW_ROWS = 2;

beforeEach(() => {
  const data: Awaited<ReturnType<typeof loadEvoluCurrentData>> = {};
  for (const [table, column, value] of secrets) {
    const rows = (data[table] ??= []);
    rows.push({
      id: `row-${rows.length}`,
      ownerId: "owner",
      [column]: value,
      amount: 42,
    });
  }
  vi.mocked(loadEvoluCurrentData).mockResolvedValue(data);
  vi.mocked(loadEvoluHistoryData).mockResolvedValue(history);
});

describe("the Evolu data screens", () => {
  it("redact each current value in the collapsed preview and once the tables are expanded", async () => {
    const container = await render(<EvoluCurrentDataScreen />);
    await settle();
    for (const { table, rowId, secret } of currentFields) {
      const cell = valueCell(currentTable(container, table), rowId, CURRENT);
      if (Number(rowId.slice("row-".length)) < PREVIEW_ROWS)
        expectRedactedCell(cell, secret);
      else expect(cell).toBeNull();
    }
    expectNoSecretAnywhere(container);

    for (const button of container.querySelectorAll<HTMLElement>("button")) {
      await press(button);
    }
    for (const { table, rowId, secret } of currentFields) {
      expectRedactedCell(
        valueCell(currentTable(container, table), rowId, CURRENT),
        secret,
      );
    }
    expectNoSecretAnywhere(container);
    expect(container.textContent).toContain("42");
  });

  it("redact each history value, its tooltip included", async () => {
    const container = await render(<EvoluHistoryDataScreen />);
    await settle();
    const table = container.querySelector('[role="table"]');
    for (const { id, value } of history) {
      expectRedactedCell(valueCell(table, id, HISTORY), value);
    }
    expectNoSecretAnywhere(container);
  });
});
