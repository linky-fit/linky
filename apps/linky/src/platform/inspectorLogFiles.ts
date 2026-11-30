import type { CollectedInspectorRow } from "@linky-fit/linky-core/inspector/inspectorRows";
import { serializeInspectorLogsNdjson } from "@linky-fit/linky-core/inspector/persistentInspectorLogBuffer";
import { downloadFileInBrowser } from "./fileTransfer.web";

/** Saves the inspector log as the browser's download; null where the platform cannot yet. */
export const inspectorLogFiles = {
  save: async (rows: ReadonlyArray<CollectedInspectorRow>): Promise<void> =>
    downloadFileInBrowser(
      new Blob([serializeInspectorLogsNdjson([...rows])], {
        type: "application/x-ndjson;charset=utf-8",
      }),
      `linky-inspector-logs-${new Date().toISOString().slice(0, 10)}.ndjson`,
    ),
};
