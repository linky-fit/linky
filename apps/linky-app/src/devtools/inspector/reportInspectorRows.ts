import {
  safeSessionStorageGet,
  safeSessionStorageSet,
} from "../../utils/storage";
import { prepareInspectorRows } from "@linky-fit/linky-core/inspector/prepareRows";
import { clientInspectorStore } from "./clientInspectorStore";
import {
  getInspectorEmissionEnabled,
  getInspectorEnabled,
  getInspectorLogsEnabled,
} from "./inspectorEnabled";
import { INSPECTOR_REPORT_PATH } from "@linky-fit/linky-core/inspector/inspectorRows";
import type {
  InspectorRow,
  InspectorSink,
} from "@linky-fit/linky-core/inspector/inspector";
import { isDevBuild } from "../../platform/buildEnv";

// App side of the inspector: prepare each row once, then fan it out to every
// active sink. Production builds have no HTTP reporting path.

const FLUSH_DELAY_MS = 250;
const MAX_PENDING_ROWS = 1_000;
const FAILURE_BACKOFF_MS = 5_000;

let cachedClientId: string | null = null;

// Per-tab app instance id: sessionStorage keeps it stable across reloads of
// one tab while giving every tab its own value, so the inspector can tell app
// tabs apart.
const getClientId = (): string => {
  if (cachedClientId !== null) return cachedClientId;
  cachedClientId =
    safeSessionStorageGet("linky.inspector_client_id") ?? crypto.randomUUID();
  safeSessionStorageSet("linky.inspector_client_id", cachedClientId);
  return cachedClientId;
};

const pendingRows: InspectorRow[] = [];
let flushTimeoutId: ReturnType<typeof setTimeout> | null = null;
let backoffUntilMs = 0;

const flushPendingRows = (): void => {
  flushTimeoutId = null;
  if (pendingRows.length === 0) return;
  if (Date.now() < backoffUntilMs) {
    scheduleFlush();
    return;
  }

  const rows = pendingRows.splice(0);
  void fetch(INSPECTOR_REPORT_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client: getClientId(), rows }),
    keepalive: true,
  }).catch(() => {
    // Collector unreachable (e.g. served without the dev middleware): back
    // off and drop this batch instead of buffering forever.
    backoffUntilMs = Date.now() + FAILURE_BACKOFF_MS;
  });
};

// Keeps rows reported right before navigating away, e.g. a login returning to its site.
// React Native and node have no global addEventListener.
if (isDevBuild && "addEventListener" in globalThis) {
  globalThis.addEventListener("pagehide", flushPendingRows);
}

const scheduleFlush = (): void => {
  if (flushTimeoutId !== null) return;
  flushTimeoutId = setTimeout(flushPendingRows, FLUSH_DELAY_MS);
};

const reportInspectorRows = (rows: InspectorRow[]): void => {
  if (rows.length === 0) return;

  const preparedRows = prepareInspectorRows(rows);
  const clientId = getClientId();
  if (getInspectorEnabled()) {
    clientInspectorStore.append(clientId, preparedRows);
  }

  if (getInspectorLogsEnabled()) {
    void import("./persistentInspectorLogSink")
      .then(({ appendPersistentInspectorLogs }) =>
        appendPersistentInspectorLogs(clientId, preparedRows),
      )
      .catch(() => undefined);
  }

  // Rows hold decrypted plaintext, so they may leave the device only in dev.
  if (!isDevBuild) return;

  pendingRows.push(...preparedRows);
  if (pendingRows.length > MAX_PENDING_ROWS) {
    pendingRows.splice(0, pendingRows.length - MAX_PENDING_ROWS);
  }
  scheduleFlush();
};

/** The browser's sinks: the in-page store, the persistent log and, in dev, the collector. */
export const browserInspectorSink: InspectorSink = {
  enabled: getInspectorEmissionEnabled,
  report: reportInspectorRows,
};
