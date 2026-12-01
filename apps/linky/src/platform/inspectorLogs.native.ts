import { parseCollectedInspectorRow } from "@linky-fit/linky-core/inspector/inspectorRows";
import type { InspectorLogStorage } from "@linky-fit/linky-core/inspector/persistentInspectorLog";
import { Paths } from "expo-file-system";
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
 */
export const inspectorLogStorage: InspectorLogStorage = {
  load: async () => {
    const stored = await (
      await database()
    ).getAllAsync<{ row: string }>("SELECT row FROM rows ORDER BY id");
    return stored.flatMap(({ row }) => parseRow(row) ?? []);
  },
  apply: async ({ appendedRows, deletedRows }) => {
    const db = await database();
    await db.withExclusiveTransactionAsync(async (transaction) => {
      for (const row of deletedRows)
        await transaction.runAsync("DELETE FROM rows WHERE id = ?", row.id);
      for (const row of appendedRows)
        await transaction.runAsync(
          "INSERT OR REPLACE INTO rows (id, row) VALUES (?, ?)",
          row.id,
          JSON.stringify(row),
        );
    });
  },
  clear: async () => {
    const db = await database();
    opened = null;
    await db.closeAsync();
    await deleteDatabaseAsync(DATABASE_NAME, directory());
  },
};
