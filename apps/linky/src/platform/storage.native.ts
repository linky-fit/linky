import { createEvoluDeps, createRun } from "@evolu/react-native";
import type { StringStorage } from "@linky-fit/linkstr";
import type { EvoluRun } from "@linky-fit/linksync/evolu";
import { evoluDiagnosticsConsole } from "@linky-fit/linky-core/diagnostics";
import * as Insp from "@linky-fit/linky-core/inspector";
import type { SessionState } from "@linky-fit/linky-core/platform";
import { File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import {
  deleteDatabaseAsync,
  openDatabaseAsync,
  type SQLiteDatabase,
} from "expo-sqlite";
import { Platform } from "react-native";
import {
  clearNotificationContext,
  iosAppGroup,
} from "../push/notificationContextFile.native";
import * as Low from "./nativeLowLevel.native";
import * as P from "./platformShared";
export const bankPaymentOfferStorage = P.makeKvBankPaymentOfferStorage(
  Low.deviceStorage,
);
export const createEvoluRun = (): EvoluRun => {
  const c = evoluDiagnosticsConsole();
  return createRun(createEvoluDeps(c ? { console: c } : {}));
};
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
export const inspectorLogStorage: Insp.InspectorLogStorage = {
  load: () =>
    withDb((db) =>
      db.getAllAsync<{ row: string }>("SELECT row FROM rows ORDER BY id"),
    ).then(
      (rows) =>
        rows.flatMap(({ row }) =>
          P.tryOr(
            () => Insp.parseCollectedInspectorRow(JSON.parse(row)) ?? [],
            [],
          ),
        ),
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
export const linkstrStorage: StringStorage = Low.deviceKv;
const PUSH_NSEC_KEY = "linky.push_nsec";
const opts: SecureStore.SecureStoreOptions = {
  keychainService: "linky.push",
  accessGroup: iosAppGroup,
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};
export const mirrorPushNsec = (session: SessionState): void => {
  if (session._tag === "SecretsUnavailable") return;
  if (Platform.OS === "ios")
    void (
      session._tag === "SignedIn"
        ? SecureStore.setItemAsync(PUSH_NSEC_KEY, session.secrets.nsec, opts)
        : SecureStore.deleteItemAsync(PUSH_NSEC_KEY, opts)
    ).catch(() => undefined);
  if (session._tag !== "SignedIn") P.tryOr(clearNotificationContext, undefined);
};
export const deviceSecretStore = P.makeNativeSecrets(
  Low.deviceSecureStore,
).store;
export const requestPersistentStorage = (): (() => void) => () => {};
export const withTabLock = <T>(
  _key: string,
  fn: () => Promise<T>,
): Promise<T> => fn();
