import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadEvoluCurrentData, loadEvoluHistoryData } from "../evolu";
import { renderIntoDocument } from "../testUtils/renderIntoDocument";
import { EvoluCurrentDataPage } from "./EvoluCurrentDataPage";
import { EvoluHistoryTable } from "../components/EvoluHistoryTable";

vi.mock("../app/hooks/shell", async () =>
  (await import("../testUtils/shellHooks")).shellHooksMock(),
);
vi.mock("@linky-fit/linky-core/react/useLinksync", () => ({
  useSyncOwnerIds: () => [],
}));
vi.mock("@linky-fit/linky-core/react/settings/useEvoluSettings", () => ({
  useEvoluErrorType: () => null,
  useEvoluReloadRequired: () => false,
  useEvoluSettings: () => ({
    evoluDatabaseBytes: 4096,
    evoluShards: [],
    evoluSyncOwnerIds: [],
    evoluTableCounts: {},
    requestRotateShard: vi.fn(),
    rotatingShardScope: null,
  }),
}));
vi.mock("../evolu", () => ({
  loadEvoluCurrentData: vi.fn(),
  loadEvoluHistoryData: vi.fn(),
  useLinkyEvolu: () => ({}),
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
];

const history = secrets.map(([table, column, value], index) => ({
  table,
  column,
  value,
  id: `row-${index}`,
  timestamp: "2026-09-16",
  ownerId: "owner",
}));

const expectNoSecrets = (container: HTMLElement) => {
  for (const [, , secret] of secrets) {
    expect(container.outerHTML).not.toContain(secret.slice(0, 20));
  }
  expect(container.textContent).toContain("[redacted]");
};

beforeEach(() => {
  vi.clearAllMocks();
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

describe("routine Evolu debug views", () => {
  it("redacts current values before preview and expansion", async () => {
    const view = await renderIntoDocument(<EvoluCurrentDataPage />);
    expectNoSecrets(view.container);
    for (const button of view.container.querySelectorAll("button")) {
      await act(async () => button.click());
    }
    expectNoSecrets(view.container);
    expect(view.container.textContent).toContain("42");
    await view.unmount();
  });

  it("redacts history values including full tooltip attributes", async () => {
    const view = await renderIntoDocument(
      <EvoluHistoryTable rows={history} t={(key) => key} />,
    );
    expectNoSecrets(view.container);
    expect(
      view.container.querySelector('[title="proof-spending-secret"]'),
    ).toBeNull();
    await view.unmount();
  });
});
