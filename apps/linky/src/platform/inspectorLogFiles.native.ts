import type { CollectedInspectorRow } from "@linky-fit/linky-core/inspector/inspectorRows";
import { serializeInspectorLogsNdjson } from "@linky-fit/linky-core/inspector/persistentInspectorLogBuffer";
import { saveFile } from "./fileExport";

/** Hands the inspector log to the share sheet, which also offers saving it. */
export const inspectorLogFiles: {
  readonly save: (
    rows: ReadonlyArray<CollectedInspectorRow>,
    title: string,
  ) => Promise<void>;
} | null = {
  save: (rows, title) =>
    saveFile({
      bytes: serializeInspectorLogsNdjson([...rows]),
      fileName: `linky-inspector-logs-${new Date().toISOString().slice(0, 10)}.ndjson`,
      type: "application/x-ndjson",
      title,
    }),
};
