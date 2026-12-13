import type {
  InspectorRow,
  InspectorSink,
} from "@linky-fit/linky-core/inspector/inspector";
import {
  INSPECTOR_ENABLED_STORAGE_KEY,
  INSPECTOR_LOGS_ENABLED_STORAGE_KEY,
  readInspectorPreference,
  resolveInspectorEmissionEnabled,
  resolveInspectorEnabled,
} from "@linky-fit/linky-core/inspector/inspectorPrefs";
import { INSPECTOR_REPORT_PATH } from "@linky-fit/linky-core/inspector/inspectorRows";
import { createInspectorStore } from "@linky-fit/linky-core/inspector/inspectorStore";
import {
  makePersistentInspectorLog,
  type InspectorLogStorage,
} from "@linky-fit/linky-core/inspector/persistentInspectorLog";
import { prepareInspectorRows } from "@linky-fit/linky-core/inspector/prepareRows";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { isRecord } from "@linky-fit/linky-core/utils/unknown";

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
  const pending: InspectorRow[] = [];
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
    void send(INSPECTOR_REPORT_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client, rows }),
      keepalive: true,
    }).catch(() => {
      backoffUntil = Date.now() + 5_000;
    });
  };

  return (clientId: string, rows: ReadonlyArray<InspectorRow>): void => {
    client = clientId;
    pending.push(...rows);
    if (pending.length > 1_000) pending.splice(0, pending.length - 1_000);
    schedule();
  };
};

export type DevCollector = ReturnType<typeof makeDevCollector>;

export const makeAppInspector = (
  storage: InspectorLogStorage,
  devCollector: DevCollector | null = null,
) => {
  const store = createInspectorStore();
  const log = makePersistentInspectorLog(storage);
  const listeners = new Set<() => void>();
  let setup: { readonly kv: KeyValuePort; readonly isDev: boolean } | null =
    null;
  let live = false;
  let logs = false;

  const notify = () => listeners.forEach((l) => l());
  const emitting = () =>
    setup !== null && resolveInspectorEmissionEnabled(setup.isDev, live, logs);

  const restoreKeptRows = async () => {
    const kept = await log.rows();
    let batchClient: string | null = null;
    let batch: InspectorRow[] = [];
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
      live = resolveInspectorEnabled(
        readInspectorPreference(next.kv.getItem(INSPECTOR_ENABLED_STORAGE_KEY)),
        next.isDev,
      );
      logs =
        readInspectorPreference(
          next.kv.getItem(INSPECTOR_LOGS_ENABLED_STORAGE_KEY),
        ) ?? false;
      if (logs && live) void restoreKeptRows().catch(() => undefined);
      notify();
    },
    liveEnabled: () => live,
    logsEnabled: () => logs,
    setLiveEnabled: (enabled: boolean) => {
      setup?.kv.setItem(INSPECTOR_ENABLED_STORAGE_KEY, String(enabled));
      live = enabled;
      if (!enabled) store.clear();
      notify();
    },
    setLogsEnabled: (enabled: boolean) => {
      setup?.kv.setItem(INSPECTOR_LOGS_ENABLED_STORAGE_KEY, String(enabled));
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
        const prepared = prepareInspectorRows(rows).map((r) => ({
          ...r,
          payload: dropFileNames(r.payload),
        }));
        if (live) store.append(CLIENT_ID, prepared);
        if (logs) log.append(CLIENT_ID, prepared);
        devCollector?.(CLIENT_ID, prepared);
      },
    } satisfies InspectorSink,
  };
};

export type AppInspector = ReturnType<typeof makeAppInspector>;
