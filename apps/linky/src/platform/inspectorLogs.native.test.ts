import type { CollectedInspectorRow } from "@linky-fit/linky-core/inspector/inspectorRows";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** The phone's SQLite files, by directory and name, each a table of rows by id. */
const disk = vi.hoisted(() => ({
  cache: "file:///data/cache/",
  files: new Map<string, Map<number, string>>(),
  open: new Set<string>(),
}));

vi.mock("expo-file-system", () => ({ Paths: { cache: { uri: disk.cache } } }));

vi.mock("expo-sqlite", () => {
  const pathOf = (name: string, directory: string | undefined) =>
    `${directory ?? "documents"}/${name}`;
  return {
    openDatabaseAsync: async (
      name: string,
      _options: unknown,
      directory?: string,
    ) => {
      const path = pathOf(name, directory);
      const rows = disk.files.get(path) ?? new Map<number, string>();
      disk.files.set(path, rows);
      disk.open.add(path);
      const runAsync = async (sql: string, id: number, row?: string) => {
        if (sql.startsWith("DELETE")) rows.delete(id);
        else if (row !== undefined) rows.set(id, row);
      };
      return {
        execAsync: async () => {},
        getAllAsync: async () =>
          [...rows.entries()]
            .sort(([a], [b]) => a - b)
            .map(([, row]) => ({ row })),
        runAsync,
        withExclusiveTransactionAsync: async (
          task: (transaction: { runAsync: typeof runAsync }) => Promise<void>,
        ) => task({ runAsync }),
        closeAsync: async () => void disk.open.delete(path),
      };
    },
    deleteDatabaseAsync: async (name: string, directory?: string) => {
      const path = pathOf(name, directory);
      if (disk.open.has(path)) throw new Error("database is open");
      if (!disk.files.delete(path)) throw new Error("no such database");
    },
  };
});

const row = (id: number): CollectedInspectorRow => ({
  id,
  client: "app-test",
  at: 1_700_000_000_000 + id,
  channel: "app.log",
  tag: "test.row",
  summary: `row ${id}`,
  links: {},
  payload: {},
});

/** The store as a fresh app start opens it. */
const startApp = async () => {
  vi.resetModules();
  return (await import("./inspectorLogs.native")).inspectorLogStorage;
};

beforeEach(() => {
  disk.files.clear();
  disk.open.clear();
});

describe("the inspector's log on a phone", () => {
  it("keeps its rows in a database of its own in the cache directory, which no backup copies", async () => {
    const inspectorLogStorage = await startApp();
    await inspectorLogStorage.apply({
      appendedRows: [row(1), row(2), row(3)],
      deletedRows: [],
    });
    await inspectorLogStorage.apply({
      appendedRows: [],
      deletedRows: [row(2)],
    });
    expect([...disk.files.keys()]).toEqual([
      `${disk.cache}/linky.inspector.db`,
    ]);
    expect(await (await startApp()).load()).toEqual([row(1), row(3)]);
  });

  it("deletes its file when cleared, and starts an empty one on the next write", async () => {
    const inspectorLogStorage = await startApp();
    await inspectorLogStorage.apply({
      appendedRows: [row(1)],
      deletedRows: [],
    });
    await inspectorLogStorage.clear();
    expect(disk.files.size).toBe(0);

    await inspectorLogStorage.apply({
      appendedRows: [row(2)],
      deletedRows: [],
    });
    expect(await inspectorLogStorage.load()).toEqual([row(2)]);
  });
});
