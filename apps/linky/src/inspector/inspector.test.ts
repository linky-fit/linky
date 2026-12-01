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

const memoryStorage = (initial: CollectedInspectorRow[] = []) => {
  const rows = new Map(initial.map((kept) => [kept.id, kept]));
  const storage: InspectorLogStorage = {
    load: async () => [...rows.values()],
    apply: async ({ appendedRows, deletedRows }) => {
      for (const deleted of deletedRows) rows.delete(deleted.id);
      for (const appended of appendedRows) rows.set(appended.id, appended);
    },
    clear: async () => rows.clear(),
  };
  return { rows, storage };
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const flush = () => vi.advanceTimersByTimeAsync(300);

describe("makeAppInspector", () => {
  it("records nothing before boot reads the user's choices", () => {
    const inspector = makeAppInspector(memoryStorage().storage);
    expect(inspector.sink.enabled()).toBe(false);
    inspector.sink.report([row("early")]);
    expect(inspector.store.query().rows).toEqual([]);
  });

  it("is off in a release build until the user turns it on, and keeps the choice", () => {
    const { kv, items } = memoryKv();
    const inspector = makeAppInspector(memoryStorage().storage);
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
    const inspector = makeAppInspector(memoryStorage().storage);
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

  it("keeps the 24-hour log on the device, restores it on the next start and clears it when turned off", async () => {
    const { kv } = memoryKv({
      "linky.inspector_enabled": "true",
      "linky.inspector_logs_enabled": "true",
    });
    const { rows, storage } = memoryStorage();
    const first = makeAppInspector(storage);
    first.configure({ kv, isDev: false });
    first.sink.report([row("payment")]);
    await flush();
    expect([...rows.values()].map((kept) => kept.tag)).toEqual(["payment"]);

    const second = makeAppInspector(storage);
    second.configure({ kv, isDev: false });
    await flush();
    expect(second.store.query().rows.map((kept) => kept.tag)).toEqual([
      "payment",
    ]);

    second.setLogsEnabled(false);
    await flush();
    expect(rows.size).toBe(0);
    second.setLiveEnabled(false);
    expect(second.store.query().rows).toEqual([]);
    expect(second.sink.enabled()).toBe(false);
  });
});
