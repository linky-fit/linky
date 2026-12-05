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

/** No secret anywhere in the page, its tooltips included, and a redacted value at least for each. */
const expectRedacted = (container: HTMLElement) => {
  for (const [, , secret] of secrets) {
    expect(container.outerHTML).not.toContain(secret.slice(0, 20));
  }
  expect(
    container.querySelectorAll('[title="[redacted]"]').length,
  ).toBeGreaterThanOrEqual(secrets.length);
};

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
  it("redact the current values of every table, its full rows shown too", async () => {
    const container = await render(<EvoluCurrentDataScreen />);
    await settle();
    for (const button of container.querySelectorAll<HTMLElement>("button")) {
      await press(button);
    }
    expectRedacted(container);
    expect(container.textContent).toContain("42");
  });

  it("redact the history values, tooltips included", async () => {
    const container = await render(<EvoluHistoryDataScreen />);
    await settle();
    expectRedacted(container);
  });
});
