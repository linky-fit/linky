import { indexedDbInspectorLogStorage } from "@linky-fit/linky/platform/inspectorLogStorage.web";
import { makePersistentInspectorLog } from "@linky-fit/linky-core/inspector/persistentInspectorLog";
import { serializeInspectorLogsNdjson } from "@linky-fit/linky-core/inspector/persistentInspectorLogBuffer";

const log = makePersistentInspectorLog(indexedDbInspectorLogStorage);

export const appendPersistentInspectorLogs = log.append;
export const initializePersistentInspectorLogs = log.initialize;
export const subscribePersistentInspectorLogs = log.subscribe;
export const clearPersistentInspectorLogs = log.clear;

export const downloadPersistentInspectorLogs = async (): Promise<number> => {
  const rows = await log.rows();
  const text = serializeInspectorLogsNdjson(rows);
  const blob = new Blob([text], { type: "application/x-ndjson;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `linky-inspector-logs-${new Date().toISOString().slice(0, 10)}.ndjson`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  return rows.length;
};
