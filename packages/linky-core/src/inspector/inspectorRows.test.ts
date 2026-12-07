import { describe, expect, it } from "vitest";

import { parseInspectorRow } from "./inspectorRows";

const baseRow = {
  at: 1_700_000_000_000,
  channel: "cashu.wire",
  tag: "QuoteCreated",
  summary: "created quote",
  links: {},
  payload: null,
};

describe("inspector rows", () => {
  it("maps legacy link fields and relay context", () => {
    expect(
      parseInspectorRow({
        ...baseRow,
        channel: "wire",
        links: {
          wrapIds: ["wrap-1", "wrap-2"],
          rumorId: "rumor-1",
          clientId: "client-1",
          relay: "wss://relay.test",
        },
      }),
    ).toEqual({
      ...baseRow,
      channel: "wire",
      links: {
        wrap: ["wrap-1", "wrap-2"],
        rumor: "rumor-1",
        client: "client-1",
      },
      context: { relay: "wss://relay.test" },
    });
  });
});
