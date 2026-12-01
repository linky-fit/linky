import type { CollectedInspectorRow } from "@linky-fit/linky-core/inspector/inspectorRows";
import { makePersistentInspectorLog } from "@linky-fit/linky-core/inspector/persistentInspectorLog";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The phone's SQLite files by path, the journal, WAL and shared-memory files
 * beside them, and its open connections; `broken` fails
 * every query, `setupFails` every schema creation, `closeFails` every close.
 */
const disk = vi.hoisted(() => ({
  cache: "file:///data/cache/",
  files: new Map<string, DatabaseSync>(),
  sidecars: new Set<string>(),
  open: new Set<{ readonly path: string }>(),
  broken: false,
  setupFails: false,
  closeFails: false,
}));

const isOpen = (path: string) =>
  [...disk.open].some((connection) => connection.path === path);

vi.mock("expo-file-system", () => ({
  Paths: { cache: { uri: disk.cache } },
  File: class {
    readonly path: string;
    constructor(directory: string, name: string) {
      this.path = `${directory}/${name}`;
    }
    get exists() {
      return disk.files.has(this.path) || disk.sidecars.has(this.path);
    }
    delete() {
      if (!disk.files.delete(this.path) && !disk.sidecars.delete(this.path))
        throw new Error("no such file");
    }
  },
}));

vi.mock("expo-sqlite", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const pathOf = (name: string, directory: string | undefined) =>
    `${directory ?? "documents"}/${name}`;
  return {
    openDatabaseAsync: async (
      name: string,
      _options: unknown,
      directory?: string,
    ) => {
      const path = pathOf(name, directory);
      const file = disk.files.get(path) ?? new DatabaseSync(":memory:");
      disk.files.set(path, file);
      const connection = { path };
      disk.open.add(connection);
      // A connection to a file the OS purged finds no table in it.
      const sqlite = () => {
        if (disk.broken || disk.files.get(path) !== file)
          throw new Error("no such table: rows");
        return file;
      };
      const runAsync = async (sql: string, ...params: SQLInputValue[]) =>
        void sqlite()
          .prepare(sql)
          .run(...params);
      return {
        execAsync: async (sql: string) => {
          if (disk.setupFails) throw new Error("disk I/O error");
          sqlite().exec(sql);
        },
        getAllAsync: async (sql: string, ...params: SQLInputValue[]) =>
          sqlite()
            .prepare(sql)
            .all(...params),
        runAsync,
        withExclusiveTransactionAsync: async (
          task: (transaction: { runAsync: typeof runAsync }) => Promise<void>,
        ) => {
          sqlite().exec("BEGIN EXCLUSIVE");
          try {
            await task({ runAsync });
            file.exec("COMMIT");
          } catch (error) {
            file.exec("ROLLBACK");
            throw error;
          }
        },
        closeAsync: async () => {
          if (disk.closeFails) throw new Error("unable to close");
          disk.open.delete(connection);
        },
      };
    },
    deleteDatabaseAsync: async (name: string, directory?: string) => {
      const path = pathOf(name, directory);
      if (isOpen(path)) throw new Error("database is open");
      if (!disk.files.delete(path)) throw new Error("no such database");
      for (const sidecar of disk.sidecars)
        if (sidecar.startsWith(`${path}-`)) disk.sidecars.delete(sidecar);
    },
  };
});

/** When the test file loaded, so its rows are within the log's 24 hours. */
const loadedAt = Date.now();

const row = (id: number): CollectedInspectorRow => ({
  id,
  client: "app-test",
  at: loadedAt + id,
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

const HOUR_MS = 60 * 60 * 1_000;

/** The ids the log's file holds, as SQLite has them. */
const storedIds = () =>
  disk.files
    .get(LOG_FILE)
    ?.prepare("SELECT id FROM rows ORDER BY id")
    .all()
    .map(({ id }) => id);

beforeEach(() => {
  disk.files.clear();
  disk.sidecars.clear();
  disk.open.clear();
  disk.broken = false;
  disk.setupFails = false;
  disk.closeFails = false;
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

  it("deletes the rows past 24 hours that a failed write could not, once the file opens again", async () => {
    vi.useFakeTimers();
    const log = makePersistentInspectorLog(await startApp());
    await log.initialize();
    log.append("app-test", [recorded(1)]);
    await vi.runAllTimersAsync();

    vi.setSystemTime(Date.now() + 25 * HOUR_MS);
    disk.broken = true;
    log.append("app-test", [recorded(2)]);
    await vi.runAllTimersAsync();

    disk.broken = false;
    log.append("app-test", [recorded(3)]);
    await vi.runAllTimersAsync();
    expect(storedIds()).toEqual([3]);
  });

  it("deletes the oldest rows past the size cap when the file opens", async () => {
    await (
      await startApp()
    ).apply({
      appendedRows: [
        { ...recorded(1), payload: { text: "x".repeat(25 * 1024 * 1024) } },
        recorded(2),
      ],
      deletedRows: [],
    });

    await (await startApp()).load();
    expect(storedIds()).toEqual([2]);
  });

  it("deletes the files SQLite left beside a database the OS purged", async () => {
    const inspectorLogStorage = await startApp();
    await inspectorLogStorage.apply({
      appendedRows: [row(1)],
      deletedRows: [],
    });
    disk.files.delete(LOG_FILE);
    for (const suffix of ["-journal", "-wal", "-shm"])
      disk.sidecars.add(`${LOG_FILE}${suffix}`);

    await inspectorLogStorage.clear();
    expect(disk.sidecars.size).toBe(0);
  });

  it("closes a database whose schema it could not create, so clearing still deletes its file", async () => {
    const inspectorLogStorage = await startApp();
    disk.setupFails = true;
    disk.closeFails = true;
    await inspectorLogStorage.apply({
      appendedRows: [row(1)],
      deletedRows: [],
    });

    disk.setupFails = false;
    disk.closeFails = false;
    await inspectorLogStorage.clear();
    expect(disk.open.size).toBe(0);
    expect(disk.files.size).toBe(0);
  });
});
