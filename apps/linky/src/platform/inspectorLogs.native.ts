import { parseCollectedInspectorRow } from "@linky-fit/linky-core/inspector/inspectorRows";
import type { InspectorLogStorage } from "@linky-fit/linky-core/inspector/persistentInspectorLog";
import { File, Paths } from "expo-file-system";
import {
  deleteDatabaseAsync,
  openDatabaseAsync,
  type SQLiteDatabase,
} from "expo-sqlite";

const DATABASE_NAME = "linky.inspector.db";

/**
 * The OS cache directory, which neither iCloud nor a device backup on iOS
 * nor Android's auto backup or device transfer copies.
 */
const directory = (): string => Paths.cache.uri;

/** The files SQLite keeps beside the database, which outlive it when the OS purges only the database. */
const sidecarFiles = (): File[] =>
  ["-journal", "-wal", "-shm"].map(
    (suffix) => new File(directory(), `${DATABASE_NAME}${suffix}`),
  );

/** The shared log buffer's limits, which the file keeps to even for rows the buffer no longer knows. */
const MAX_AGE_MS = 24 * 60 * 60 * 1_000;
const MAX_SIZE = 25 * 1024 * 1024;

const pruneRows = async (db: SQLiteDatabase): Promise<void> => {
  await db.runAsync(
    "DELETE FROM rows WHERE json_extract(row, '$.at') < ?",
    Date.now() - MAX_AGE_MS,
  );
  await db.runAsync(
    "DELETE FROM rows WHERE id IN (SELECT id FROM (SELECT id, SUM(length(row)) OVER (ORDER BY id DESC) AS newer FROM rows) WHERE newer > ?)",
    MAX_SIZE,
  );
};

let opened: Promise<SQLiteDatabase> | null = null;
/** The connection last opened, set up or not, held until it closes. */
let connection: SQLiteDatabase | null = null;

const closeConnection = async (): Promise<void> => {
  await connection?.closeAsync();
  connection = null;
};

const openLog = async (): Promise<SQLiteDatabase> => {
  await closeConnection();
  const db = await openDatabaseAsync(DATABASE_NAME, undefined, directory());
  connection = db;
  await db.execAsync(
    "CREATE TABLE IF NOT EXISTS rows (id INTEGER PRIMARY KEY, row TEXT NOT NULL)",
  );
  await pruneRows(db);
  return db;
};

const database = (): Promise<SQLiteDatabase> => {
  opened ??= openLog().catch(async (error: unknown) => {
    opened = null;
    await closeConnection().catch(() => undefined);
    throw error;
  });
  return opened;
};

const closeLog = async (): Promise<void> => {
  const pending = opened;
  opened = null;
  await pending?.catch(() => undefined);
  await closeConnection();
};

/** Runs `task` on the log's database, opened afresh once when it fails, as after the OS purged the file from its cache. */
const onLog = async <T>(
  task: (db: SQLiteDatabase) => Promise<T>,
): Promise<T> => {
  try {
    return await task(await database());
  } catch {
    await closeLog();
    return task(await database());
  }
};

const parseRow = (value: string) => {
  try {
    return parseCollectedInspectorRow(JSON.parse(value));
  } catch {
    return null;
  }
};

/**
 * The inspector log's rows in a database of their own, kept out of every
 * backup because they hold decrypted plaintext; clearing deletes its files.
 * Rows it cannot read or write even in a reopened file are dropped, so the
 * log keeps recording. Every open prunes the file to the buffer's limits, so
 * the rows a failed write could not delete go once the file opens again.
 */
export const inspectorLogStorage: InspectorLogStorage = {
  load: () =>
    onLog((db) =>
      db.getAllAsync<{ row: string }>("SELECT row FROM rows ORDER BY id"),
    ).then(
      (stored) => stored.flatMap(({ row }) => parseRow(row) ?? []),
      () => [],
    ),
  apply: ({ appendedRows, deletedRows }) =>
    onLog((db) =>
      db.withExclusiveTransactionAsync(async (transaction) => {
        for (const row of deletedRows)
          await transaction.runAsync("DELETE FROM rows WHERE id = ?", row.id);
        for (const row of appendedRows)
          await transaction.runAsync(
            "INSERT OR REPLACE INTO rows (id, row) VALUES (?, ?)",
            row.id,
            JSON.stringify(row),
          );
      }),
    ).catch(() => undefined),
  clear: async () => {
    await closeLog();
    if (new File(directory(), DATABASE_NAME).exists)
      await deleteDatabaseAsync(DATABASE_NAME, directory());
    for (const file of sidecarFiles()) if (file.exists) file.delete();
  },
};
