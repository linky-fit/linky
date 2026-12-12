import type { CollectedInspectorRow, InspectorRow } from "./inspectorRows";
import {
  appendPersistentInspectorLogRows,
  createPersistentInspectorLogState,
  getPersistentInspectorLogRows,
  getPersistentInspectorLogStats,
  type IncomingPersistentInspectorRow,
  type PersistentInspectorLogState,
  type PersistentInspectorLogStats,
} from "./persistentInspectorLogBuffer";

export interface InspectorLogStorage {
  apply: (mutation: {
    appendedRows: CollectedInspectorRow[];
    deletedRows: CollectedInspectorRow[];
  }) => Promise<void>;
  clear: () => Promise<void>;
  load: () => Promise<CollectedInspectorRow[]>;
}

export const makePersistentInspectorLog = (storage: InspectorLogStorage) => {
  const pendingRows: IncomingPersistentInspectorRow[] = [];
  const listeners = new Set<(stats: PersistentInspectorLogStats) => void>();
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let state: PersistentInspectorLogState | null = null;
  let init: Promise<PersistentInspectorLogState> | null = null;
  let queue = Promise.resolve();

  const notify = (): void => {
    if (state === null) return;
    const stats = getPersistentInspectorLogStats(state);
    for (const listener of listeners) listener(stats);
  };

  const clearTimer = (): void => {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  };

  const enqueue = <T>(op: () => Promise<T>): Promise<T> => {
    const result = queue.then(op, op);
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };

  const ensureState = (): Promise<PersistentInspectorLogState> => {
    if (state !== null) return Promise.resolve(state);
    init ??= (async () => {
      const initialized = createPersistentInspectorLogState(
        await storage.load(),
        Date.now(),
      );
      await storage.apply(initialized);
      state = initialized.state;
      notify();
      return initialized.state;
    })();
    return init;
  };

  const flush = async (): Promise<void> => {
    clearTimer();
    if (pendingRows.length === 0) return;
    const incoming = pendingRows.splice(0);
    await enqueue(async () => {
      const mutation = appendPersistentInspectorLogRows(
        await ensureState(),
        incoming,
        Date.now(),
      );
      await storage.apply(mutation);
      state = mutation.state;
      notify();
    });
  };

  return {
    append(client: string, rows: InspectorRow[]): void {
      pendingRows.push(...rows.map((row) => ({ client, row })));
      if (flushTimer === null) {
        flushTimer = setTimeout(() => void flush(), 250);
      }
    },
    initialize: async (): Promise<PersistentInspectorLogStats> =>
      getPersistentInspectorLogStats(await enqueue(ensureState)),
    subscribe(listener: (stats: PersistentInspectorLogStats) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async clear(): Promise<void> {
      pendingRows.length = 0;
      clearTimer();
      await enqueue(async () => {
        await storage.clear();
        state = { entries: [], nextId: state?.nextId ?? 1, totalSize: 0 };
        init = Promise.resolve(state);
        notify();
      });
    },
    async rows(): Promise<CollectedInspectorRow[]> {
      await flush();
      return getPersistentInspectorLogRows(await enqueue(ensureState));
    },
  };
};
