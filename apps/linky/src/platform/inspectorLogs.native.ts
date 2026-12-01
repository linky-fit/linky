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

let opened: Promise<SQLiteDatabase> | null = null;

const openLog = async (): Promise<SQLiteDatabase> => {
  const db = await openDatabaseAsync(DATABASE_NAME, undefined, directory());
  await db.execAsync(
    "CREATE TABLE IF NOT EXISTS rows (id INTEGER PRIMARY KEY, row TEXT NOT NULL)",
  );
  return db;
};

const database = (): Promise<SQLiteDatabase> => {
  opened ??= openLog().catch((error: unknown) => {
    opened = null;
    throw error;
  });
  return opened;
};

const closeLog = async (): Promise<void> => {
  const db = opened;
  opened = null;
  await db?.then((open) => open.closeAsync()).catch(() => undefined);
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
 * backup because they hold decrypted plaintext; clearing deletes its file.
 * Rows it cannot read or write even in a reopened file are dropped, so the
 * log keeps recording.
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
  },
};
