import * as Insp from "@linky-fit/linky-core/inspector";
import type { KeyValuePort } from "@linky-fit/linky-core/platform";
import { isRecord } from "@linky-fit/linky-core/utils";
import { useSyncExternalStore } from "react";
import { saveFile } from "../platform/files";
import { inspectorLogStorage } from "../platform/storage";
const dropFileNames = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(dropFileNames)
    : isRecord(v)
      ? Object.fromEntries(
          Object.entries(v)
            .filter(([k]) => k !== "fileName")
            .map(([k, f]) => [k, dropFileNames(f)]),
        )
      : v;
const CLIENT_ID = `app-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
export const makeDevCollector = (send: typeof fetch = fetch) => {
  const pending: Insp.InspectorRow[] = [];
  let client = "";
  let timer: ReturnType<typeof setTimeout> | null = null;
  let backoffUntil = 0;
  const schedule = () => {
    timer ??= setTimeout(flush, 250);
  };
  const flush = () => {
    timer = null;
    if (pending.length === 0) return;
    if (Date.now() < backoffUntil) return schedule();
    const rows = pending.splice(0);
    void send(Insp.INSPECTOR_REPORT_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client, rows }),
      keepalive: true,
    }).catch(() => {
      backoffUntil = Date.now() + 5_000;
    });
  };
  return (clientId: string, rows: ReadonlyArray<Insp.InspectorRow>): void => {
    client = clientId;
    pending.push(...rows);
    if (pending.length > 1_000) pending.splice(0, pending.length - 1_000);
    schedule();
  };
};
export type DevCollector = ReturnType<typeof makeDevCollector>;
export const makeAppInspector = (
  storage: Insp.InspectorLogStorage,
  devCollector: DevCollector | null = null,
) => {
  const store = Insp.createInspectorStore();
  const log = Insp.makePersistentInspectorLog(storage);
  const listeners = new Set<() => void>();
  let setup: { readonly kv: KeyValuePort; readonly isDev: boolean } | null =
    null;
  let live = false;
  let logs = false;
  const notify = () => listeners.forEach((l) => l());
  const emitting = () =>
    setup !== null &&
    Insp.resolveInspectorEmissionEnabled(setup.isDev, live, logs);
  const restoreKeptRows = async () => {
    const kept = await log.rows();
    let batchClient: string | null = null;
    let batch: Insp.InspectorRow[] = [];
    for (const row of kept) {
      if (batchClient !== null && row.client !== batchClient) {
        store.append(batchClient, batch);
        batch = [];
      }
      batchClient = row.client;
      batch.push(row);
    }
    if (batchClient !== null && batch.length > 0)
      store.append(batchClient, batch);
  };
  return {
    store,
    log,
    configure: (next: {
      readonly kv: KeyValuePort;
      readonly isDev: boolean;
    }) => {
      setup = next;
      live = Insp.resolveInspectorEnabled(
        Insp.readInspectorPreference(
          next.kv.getItem(Insp.INSPECTOR_ENABLED_STORAGE_KEY),
        ),
        next.isDev,
      );
      logs =
        Insp.readInspectorPreference(
          next.kv.getItem(Insp.INSPECTOR_LOGS_ENABLED_STORAGE_KEY),
        ) ?? false;
      if (logs && live) void restoreKeptRows().catch(() => undefined);
      notify();
    },
    liveEnabled: () => live,
    logsEnabled: () => logs,
    setLiveEnabled: (enabled: boolean) => {
      setup?.kv.setItem(Insp.INSPECTOR_ENABLED_STORAGE_KEY, String(enabled));
      live = enabled;
      if (!enabled) store.clear();
      notify();
    },
    setLogsEnabled: (enabled: boolean) => {
      setup?.kv.setItem(
        Insp.INSPECTOR_LOGS_ENABLED_STORAGE_KEY,
        String(enabled),
      );
      logs = enabled;
      if (!enabled) void log.clear().catch(() => undefined);
      notify();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    sink: {
      enabled: emitting,
      report: (rows) => {
        if (rows.length === 0 || !emitting()) return;
        const prepared = Insp.prepareInspectorRows(rows).map((r) => ({
          ...r,
          payload: dropFileNames(r.payload),
        }));
        if (live) store.append(CLIENT_ID, prepared);
        if (logs) log.append(CLIENT_ID, prepared);
        devCollector?.(CLIENT_ID, prepared);
      },
    } satisfies Insp.InspectorSink,
  };
};
export type AppInspector = ReturnType<typeof makeAppInspector>;
export const appInspector = makeAppInspector(
  inspectorLogStorage,
  typeof __DEV__ !== "undefined" && __DEV__ && typeof document !== "undefined"
    ? makeDevCollector()
    : null,
);
export const useInspectorPrefs = () => ({
  live: useSyncExternalStore(appInspector.subscribe, appInspector.liveEnabled),
  logs: useSyncExternalStore(appInspector.subscribe, appInspector.logsEnabled),
  emitting: useSyncExternalStore(
    appInspector.subscribe,
    appInspector.sink.enabled,
  ),
});
export const saveLogFile = ({
  name,
  extension,
  type,
  text,
  title,
}: {
  readonly name: string;
  readonly extension: string;
  readonly type: string;
  readonly text: string;
  readonly title: string;
}): Promise<void> =>
  saveFile({
    bytes: text,
    fileName: `linky-${name}-${new Date().toISOString().slice(0, 10)}.${extension}`,
    type,
    title,
  });
