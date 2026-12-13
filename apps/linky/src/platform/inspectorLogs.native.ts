import { parseCollectedInspectorRow } from "@linky-fit/linky-core/inspector/inspectorRows";
import type { InspectorLogStorage } from "@linky-fit/linky-core/inspector/persistentInspectorLog";
import { File, Paths } from "expo-file-system";
import {
  deleteDatabaseAsync,
  openDatabaseAsync,
  type SQLiteDatabase,
} from "expo-sqlite";

const DB = "linky.inspector.db";
const dir = () => Paths.cache.uri;
let opened: Promise<SQLiteDatabase> | null = null;
let conn: SQLiteDatabase | null = null;

const close = async () => {
  const p = opened;
  opened = null;
  await p?.catch(() => {});
  await conn?.closeAsync();
  conn = null;
};

const open = () =>
  (opened ??= (async () => {
    await conn?.closeAsync();
    const db = await openDatabaseAsync(DB, undefined, dir());
    conn = db;
    await db.execAsync(
      "CREATE TABLE IF NOT EXISTS rows (id INTEGER PRIMARY KEY, row TEXT NOT NULL)",
    );
    await db.runAsync(
      "DELETE FROM rows WHERE json_extract(row, '$.at') < ?",
      Date.now() - 86_400_000,
    );
    await db.runAsync(
      "DELETE FROM rows WHERE id IN (SELECT id FROM (SELECT id, SUM(length(row)) OVER (ORDER BY id DESC) AS n FROM rows) WHERE n > ?)",
      25 * 1024 * 1024,
    );
    return db;
  })().catch(async (e: unknown) => {
    opened = null;
    await conn?.closeAsync().catch(() => {});
    conn = null;
    throw e;
  }));

const withDb = async <T>(
  fn: (db: SQLiteDatabase) => Promise<T>,
): Promise<T> => {
  try {
    return await fn(await open());
  } catch {
    await close();
    return fn(await open());
  }
};

export const inspectorLogStorage: InspectorLogStorage = {
  load: () =>
    withDb((db) =>
      db.getAllAsync<{ row: string }>("SELECT row FROM rows ORDER BY id"),
    ).then(
      (rows) =>
        rows.flatMap(({ row }) => {
          try {
            return parseCollectedInspectorRow(JSON.parse(row)) ?? [];
          } catch {
            return [];
          }
        }),
      () => [],
    ),
  apply: ({ appendedRows, deletedRows }) =>
    withDb((db) =>
      db.withExclusiveTransactionAsync(async (tx) => {
        for (const r of deletedRows)
          await tx.runAsync("DELETE FROM rows WHERE id = ?", r.id);
        for (const r of appendedRows)
          await tx.runAsync(
            "INSERT OR REPLACE INTO rows (id, row) VALUES (?, ?)",
            r.id,
            JSON.stringify(r),
          );
      }),
    ).catch(() => {}),
  clear: async () => {
    await close();
    if (new File(dir(), DB).exists) await deleteDatabaseAsync(DB, dir());
    for (const s of ["-journal", "-wal", "-shm"]) {
      const f = new File(dir(), `${DB}${s}`);
      if (f.exists) f.delete();
    }
  },
};
