import type { CollectedInspectorRow } from "@linky-fit/linky-core/inspector/inspectorRows";
import { makePersistentInspectorLog } from "@linky-fit/linky-core/inspector/persistentInspectorLog";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The phone's SQLite files, by directory and name, each a table of rows by id; `broken` fails every query. */
const disk = vi.hoisted(() => ({
  cache: "file:///data/cache/",
  files: new Map<string, Map<number, string>>(),
  open: new Set<string>(),
  broken: false,
}));

vi.mock("expo-file-system", () => ({
  Paths: { cache: { uri: disk.cache } },
  File: class {
    readonly exists: boolean;
    constructor(directory: string, name: string) {
      this.exists = disk.files.has(`${directory}/${name}`);
    }
  },
}));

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
      // A connection to a file the OS purged finds no table in it.
      const table = () => {
        if (disk.broken || disk.files.get(path) !== rows)
          throw new Error("no such table: rows");
        return rows;
      };
      const runAsync = async (sql: string, id: number, row?: string) => {
        if (sql.startsWith("DELETE")) table().delete(id);
        else if (row !== undefined) table().set(id, row);
      };
      return {
        execAsync: async () => {},
        getAllAsync: async () =>
          [...table().entries()]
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

/** A row recorded now, which the 24-hour log keeps. */
const recorded = (id: number) => ({ ...row(id), at: Date.now() });

/** The store as a fresh app start opens it. */
const startApp = async () => {
  vi.resetModules();
  return (await import("./inspectorLogs.native")).inspectorLogStorage;
};

/** What the next start reads back from the file. */
const storedSummaries = async () =>
  (await (await startApp()).load()).map(({ summary }) => summary);

const LOG_FILE = `${disk.cache}/linky.inspector.db`;

beforeEach(() => {
  disk.files.clear();
  disk.open.clear();
  disk.broken = false;
});

afterEach(() => vi.useRealTimers());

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
    expect([...disk.files.keys()]).toEqual([LOG_FILE]);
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

  it("opens a new file once the OS purged the open one from its cache, and keeps recording into it", async () => {
    vi.useFakeTimers();
    const log = makePersistentInspectorLog(await startApp());
    await log.initialize();
    log.append("app-test", [recorded(1)]);
    await vi.runAllTimersAsync();

    disk.files.delete(LOG_FILE);
    log.append("app-test", [recorded(2)]);
    await vi.runAllTimersAsync();

    expect(disk.files.has(LOG_FILE)).toBe(true);
    expect(await storedSummaries()).toEqual(["row 2"]);
  });

  it("drops the rows it cannot store, and stores the next ones", async () => {
    vi.useFakeTimers();
    const log = makePersistentInspectorLog(await startApp());
    await log.initialize();
    disk.broken = true;
    log.append("app-test", [recorded(1)]);
    await vi.runAllTimersAsync();

    disk.broken = false;
    log.append("app-test", [recorded(2)]);
    await vi.runAllTimersAsync();
    expect(await storedSummaries()).toEqual(["row 2"]);
  });

  it("clears a log whose file the OS already purged", async () => {
    const inspectorLogStorage = await startApp();
    await inspectorLogStorage.apply({
      appendedRows: [row(1)],
      deletedRows: [],
    });
    disk.files.delete(LOG_FILE);
    await inspectorLogStorage.clear();
    expect(disk.open.size).toBe(0);
  });
});
