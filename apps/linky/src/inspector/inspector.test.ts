import type { InspectorRow } from "@linky-fit/linky-core/inspector/inspector";
import type { CollectedInspectorRow } from "@linky-fit/linky-core/inspector/inspectorRows";
import type { InspectorLogStorage } from "@linky-fit/linky-core/inspector/persistentInspectorLog";
import { memoryKv } from "@linky-fit/linky-core/testing/appRegistry";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeAppInspector } from "./inspector";

const row = (tag: string, payload: unknown = {}): InspectorRow => ({
  at: Date.now(),
  channel: "app.log",
  tag,
  summary: tag,
  links: {},
  payload,
});

const memoryStorage = (): InspectorLogStorage => {
  const rows = new Map<CollectedInspectorRow["id"], CollectedInspectorRow>();
  return {
    load: async () => [...rows.values()],
    apply: async ({ appendedRows, deletedRows }) => {
      for (const deleted of deletedRows) rows.delete(deleted.id);
      for (const appended of appendedRows) rows.set(appended.id, appended);
    },
    clear: async () => rows.clear(),
  };
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("makeAppInspector", () => {
  it("is off in a release build until the user turns it on, and keeps the choice", () => {
    const { kv, items } = memoryKv();
    const inspector = makeAppInspector(memoryStorage());
    inspector.configure({ kv, isDev: false });
    expect(inspector.sink.enabled()).toBe(false);
    inspector.setLiveEnabled(true);
    expect(items.get("linky.inspector_enabled")).toBe("true");
    inspector.sink.report([row("send", { text: "x".repeat(20_000) })]);
    const [kept] = inspector.store.query().rows;
    expect(kept?.tag).toBe("send");
    expect(JSON.stringify(kept?.payload).length).toBeLessThan(11_000);
  });

  it("keeps a chat file's name out of every row, at any depth", () => {
    const { kv } = memoryKv();
    const inspector = makeAppInspector(memoryStorage());
    inspector.configure({ kv, isDev: false });
    inspector.setLiveEnabled(true);
    inspector.sink.report([
      row("chat.sendImage", {
        params: {
          image: { fileName: "invoice.pdf", fileType: "application/pdf" },
        },
        list: [{ fileName: "a.png", size: 1 }],
      }),
    ]);
    const [kept] = inspector.store.query().rows;
    expect(kept?.payload).toEqual({
      params: { image: { fileType: "application/pdf" } },
      list: [{ size: 1 }],
    });
  });
});
