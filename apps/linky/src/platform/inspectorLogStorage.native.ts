import { parseCollectedInspectorRow } from "@linky-fit/linky-core/inspector/inspectorRows";
import { Storage } from "expo-sqlite/kv-store";
import type { InspectorLogStorage } from "@linky-fit/linky-core/inspector/persistentInspectorLog";

const ROW_KEY_PREFIX = "linky.inspector_logs.row.";

const rowKeys = async (): Promise<string[]> =>
  (await Storage.getAllKeys()).filter((key) => key.startsWith(ROW_KEY_PREFIX));

/**
 * The inspector log's rows in the app's key-value table, one entry each, so
 * clearing the device's storage at logout takes them too.
 */
export const inspectorLogStorage: InspectorLogStorage = {
  load: async () => {
    const values = await Promise.all(
      (await rowKeys()).map((key) => Storage.getItem(key)),
    );
    return values.flatMap((value) => {
      if (value === null) return [];
      try {
        const row = parseCollectedInspectorRow(JSON.parse(value));
        return row ? [row] : [];
      } catch {
        return [];
      }
    });
  },
  apply: async ({ appendedRows, deletedRows }) => {
    await Promise.all([
      ...deletedRows.map((row) => Storage.removeItem(ROW_KEY_PREFIX + row.id)),
      ...appendedRows.map((row) =>
        Storage.setItem(ROW_KEY_PREFIX + row.id, JSON.stringify(row)),
      ),
    ]);
  },
  clear: async () => {
    await Promise.all((await rowKeys()).map((key) => Storage.removeItem(key)));
  },
};
