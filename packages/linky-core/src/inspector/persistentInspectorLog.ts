import type { CollectedInspectorRow, InspectorRow } from "./inspectorRows";

const FLUSH_DELAY_MS = 250;
import {
  appendPersistentInspectorLogRows,
  createPersistentInspectorLogState,
  getPersistentInspectorLogRows,
  getPersistentInspectorLogStats,
  type IncomingPersistentInspectorRow,
  type PersistentInspectorLogState,
  type PersistentInspectorLogStats,
} from "./persistentInspectorLogBuffer";

/** Where the persistent log keeps its rows on a platform. */
export interface InspectorLogStorage {
  apply: (mutation: {
    appendedRows: CollectedInspectorRow[];
    deletedRows: CollectedInspectorRow[];
  }) => Promise<void>;
  clear: () => Promise<void>;
  load: () => Promise<CollectedInspectorRow[]>;
}

/** The inspector's 24-hour log over `storage`, written in batches; one per page or app start. */
export const makePersistentInspectorLog = (storage: InspectorLogStorage) => {
  const pendingRows: IncomingPersistentInspectorRow[] = [];
  const listeners = new Set<(stats: PersistentInspectorLogStats) => void>();
  let flushTimeoutId: ReturnType<typeof setTimeout> | null = null;
  let state: PersistentInspectorLogState | null = null;
  let initialization: Promise<PersistentInspectorLogState> | null = null;
  let operationQueue = Promise.resolve();

  const notify = (): void => {
    if (state === null) return;
    const stats = getPersistentInspectorLogStats(state);
    for (const listener of listeners) listener(stats);
  };

  const enqueueOperation = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = operationQueue.then(operation, operation);
    operationQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };

  const loadState = async (): Promise<PersistentInspectorLogState> => {
    const rows = await storage.load();
    const initialized = createPersistentInspectorLogState(rows, Date.now());
    await storage.apply(initialized);
    state = initialized.state;
    notify();
    return initialized.state;
  };

  const ensureState = (): Promise<PersistentInspectorLogState> => {
    if (state !== null) return Promise.resolve(state);
    initialization ??= loadState();
    return initialization;
  };

  const flushPendingRows = async (): Promise<void> => {
    if (flushTimeoutId !== null) {
      clearTimeout(flushTimeoutId);
      flushTimeoutId = null;
    }
    if (pendingRows.length === 0) return;
    const incoming = pendingRows.splice(0);

    await enqueueOperation(async () => {
      const currentState = await ensureState();
      const mutation = appendPersistentInspectorLogRows(
        currentState,
        incoming,
        Date.now(),
      );
      await storage.apply(mutation);
      state = mutation.state;
      notify();
    });
  };

  const scheduleFlush = (): void => {
    if (flushTimeoutId !== null) return;
    flushTimeoutId = setTimeout(() => void flushPendingRows(), FLUSH_DELAY_MS);
  };

  const append = (client: string, rows: InspectorRow[]): void => {
    pendingRows.push(...rows.map((row) => ({ client, row })));
    scheduleFlush();
  };

  const initialize = async (): Promise<PersistentInspectorLogStats> => {
    const currentState = await enqueueOperation(ensureState);
    return getPersistentInspectorLogStats(currentState);
  };

  const subscribe = (
    listener: (stats: PersistentInspectorLogStats) => void,
  ): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  const clear = async (): Promise<void> => {
    pendingRows.length = 0;
    if (flushTimeoutId !== null) {
      clearTimeout(flushTimeoutId);
      flushTimeoutId = null;
    }
    await enqueueOperation(async () => {
      await storage.clear();
      const nextId = state?.nextId ?? 1;
      state = { entries: [], nextId, totalSize: 0 };
      initialization = Promise.resolve(state);
      notify();
    });
  };

  /** Every kept row, oldest first, once the pending ones are written. */
  const rows = async (): Promise<CollectedInspectorRow[]> => {
    await flushPendingRows();
    return getPersistentInspectorLogRows(await enqueueOperation(ensureState));
  };

  return { append, initialize, subscribe, clear, rows };
};

export type PersistentInspectorLog = ReturnType<
  typeof makePersistentInspectorLog
>;
