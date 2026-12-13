import {
  parseCollectedInspectorRow,
  type CollectedInspectorRow,
} from "@linky-fit/linky-core/inspector/inspectorRows";
import type { InspectorLogStorage } from "@linky-fit/linky-core/inspector/persistentInspectorLog";
import { inIdbStore } from "./browserStorage.web";

const DB = "linky.inspector_logs";
const STORE = "rows";

export const inspectorLogStorage: InspectorLogStorage = {
  async apply({ appendedRows, deletedRows }) {
    if (appendedRows.length === 0 && deletedRows.length === 0) return;
    await inIdbStore(
      DB,
      STORE,
      "readwrite",
      (s) => {
        for (const r of deletedRows) s.delete(r.id);
        for (const r of appendedRows) s.put(r);
        return () => undefined;
      },
      { keyPath: "id" },
    );
  },
  clear: () =>
    inIdbStore(DB, STORE, "readwrite", (s) => (s.clear(), () => undefined), {
      keyPath: "id",
    }),
  load: () =>
    inIdbStore(
      DB,
      STORE,
      "readonly",
      (s) => {
        const rows: CollectedInspectorRow[] = [];
        const req = s.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return;
          const row = parseCollectedInspectorRow(cursor.value);
          if (row) rows.push(row);
          cursor.continue();
        };
        return () => rows;
      },
      { keyPath: "id" },
    ),
};
