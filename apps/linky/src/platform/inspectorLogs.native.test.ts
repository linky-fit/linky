import type { CollectedInspectorRow } from "@linky-fit/linky-core/inspector/inspectorRows";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The phone's SQLite files by path and its open connections; `broken` fails
 * every query, `setupFails` every schema creation, `closeFails` every close.
 */
const disk = vi.hoisted(() => ({
  cache: "file:///data/cache/",
  files: new Map<string, DatabaseSync>(),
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
      return disk.files.has(this.path);
    }
    delete() {
      if (!disk.files.delete(this.path)) throw new Error("no such file");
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

/** The store as a fresh app start opens it. */
const startApp = async () => {
  vi.resetModules();
  return (await import("./inspectorLogs.native")).inspectorLogStorage;
};

const LOG_FILE = `${disk.cache}/linky.inspector.db`;

beforeEach(() => {
  disk.files.clear();
  disk.open.clear();
  disk.broken = false;
  disk.setupFails = false;
  disk.closeFails = false;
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
