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
import { createInspectorStore } from "@linky-fit/linky-core/inspector/inspectorStore";
import {
  makePersistentInspectorLog,
  type InspectorLogStorage,
} from "@linky-fit/linky-core/inspector/persistentInspectorLog";
import { prepareInspectorRows } from "@linky-fit/linky-core/inspector/prepareRows";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { isRecord } from "@linky-fit/linky-core/utils/unknown";
import type { DevCollector } from "./devCollector";

/** A value with every `fileName` the sender gave an attachment removed, at any depth. */
const dropFileNames = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(dropFileNames)
    : isRecord(value)
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([key]) => key !== "fileName")
            .map(([key, field]) => [key, dropFileNames(field)]),
        )
      : value;

/** A row as the Expo app keeps it: a chat file's name stays out, as its key and content do. */
const withoutFileNames = (row: InspectorRow): InspectorRow => ({
  ...row,
  payload: dropFileNames(row.payload),
});

/** This start of the app, so a timeline tells apart rows an earlier start kept. */
const CLIENT_ID = `app-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

interface Setup {
  readonly kv: KeyValuePort;
  readonly isDev: boolean;
}

/**
 * The app's inspector: the live timeline in memory (5 000 rows) and, while
 * the user keeps it, the 24-hour log on the device (25 MB). Rows hold
 * decrypted plaintext, so they leave the device only to a development
 * build's dev server (`devCollector`), and never reach the console; the log
 * lives in storage that logging out erases.
 */
export const makeAppInspector = (
  storage: InspectorLogStorage,
  devCollector: DevCollector | null = null,
) => {
  const store = createInspectorStore();
  const log = makePersistentInspectorLog(storage);
  const listeners = new Set<() => void>();
  let setup: Setup | null = null;
  let live = false;
  let logs = false;

  const notify = () => listeners.forEach((listener) => listener());
  const emitting = () =>
    setup !== null && resolveInspectorEmissionEnabled(setup.isDev, live, logs);

  /** The rows the log kept from earlier starts, put back on the timeline in client batches. */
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
    if (batchClient !== null && batch.length > 0) {
      store.append(batchClient, batch);
    }
  };

  return {
    store,
    log,
    /** Reads the user's choices; until then nothing is recorded. */
    configure: (next: Setup) => {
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
        const prepared = prepareInspectorRows(rows).map(withoutFileNames);
        if (live) store.append(CLIENT_ID, prepared);
        if (logs) log.append(CLIENT_ID, prepared);
        devCollector?.(CLIENT_ID, prepared);
      },
    } satisfies InspectorSink,
  };
};

export type AppInspector = ReturnType<typeof makeAppInspector>;
