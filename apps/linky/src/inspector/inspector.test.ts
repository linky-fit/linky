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
      for (const d of deletedRows) rows.delete(d.id);
      for (const a of appendedRows) rows.set(a.id, a);
    },
    clear: async () => rows.clear(),
  };
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("makeAppInspector", () => {
  it("is off in release until enabled, truncates large payloads, and strips fileName at any depth", () => {
    const { kv, items } = memoryKv();
    const inspector = makeAppInspector(memoryStorage());
    inspector.configure({ kv, isDev: false });
    expect(inspector.sink.enabled()).toBe(false);
    inspector.setLiveEnabled(true);
    expect(items.get("linky.inspector_enabled")).toBe("true");
    inspector.sink.report([
      row("send", { text: "x".repeat(20_000) }),
      row("chat.sendImage", {
        params: {
          image: { fileName: "invoice.pdf", fileType: "application/pdf" },
        },
        list: [{ fileName: "a.png", size: 1 }],
      }),
    ]);
    const [first, second] = inspector.store.query().rows;
    expect(first?.tag).toBe("send");
    expect(JSON.stringify(first?.payload).length).toBeLessThan(11_000);
    expect(second?.payload).toEqual({
      params: { image: { fileType: "application/pdf" } },
      list: [{ size: 1 }],
    });
  });
});
