import type { CollectedInspectorRow, InspectorRow } from "./inspectorRows";

export interface IncomingPersistentInspectorRow {
  client: string;
  row: InspectorRow;
}

interface Entry {
  row: CollectedInspectorRow;
  size: number;
}

export interface PersistentInspectorLogState {
  entries: Entry[];
  nextId: number;
  totalSize: number;
}

export interface PersistentInspectorLogStats {
  oldestAt: number | null;
  rowCount: number;
  totalSize: number;
}

interface Limits {
  maxAgeMs: number;
  maxSize: number;
}

const DEFAULT_LIMITS: Limits = {
  maxAgeMs: 24 * 60 * 60 * 1_000,
  maxSize: 25 * 1024 * 1024,
};

const byOrder = (a: CollectedInspectorRow, b: CollectedInspectorRow): number =>
  a.id - b.id || a.at - b.at;

const rowSize = (row: CollectedInspectorRow): number =>
  JSON.stringify(row).length;

const prune = (entries: Entry[], now: number, limits: Limits): Entry[] => {
  const retained = entries.filter((e) => e.row.at >= now - limits.maxAgeMs);
  let totalSize = retained.reduce((sum, e) => sum + e.size, 0);
  let start = 0;
  while (start < retained.length && totalSize > limits.maxSize) {
    totalSize -= retained[start++]?.size ?? 0;
  }
  return retained.slice(start);
};

const makeState = (
  entries: Entry[],
  nextId: number,
): PersistentInspectorLogState => ({
  entries,
  nextId,
  totalSize: entries.reduce((sum, e) => sum + e.size, 0),
});

export const createPersistentInspectorLogState = (
  rows: CollectedInspectorRow[],
  now: number,
  limits: Limits = DEFAULT_LIMITS,
) => {
  const ordered = [...rows].sort(byOrder);
  const nextId = ordered.reduce((hi, r) => Math.max(hi, r.id), 0) + 1;
  const retained = prune(
    ordered.map((row) => ({ row, size: rowSize(row) })),
    now,
    limits,
  );
  const kept = new Set(retained.map((e) => e.row));
  const appendedRows: CollectedInspectorRow[] = [];
  return {
    appendedRows,
    deletedRows: ordered.filter((r) => !kept.has(r)),
    state: makeState(retained, nextId),
  };
};

export const appendPersistentInspectorLogRows = (
  state: PersistentInspectorLogState,
  incoming: IncomingPersistentInspectorRow[],
  now: number,
  limits: Limits = DEFAULT_LIMITS,
) => {
  let nextId = state.nextId;
  const added = incoming.map(({ client, row }) => {
    const collected: CollectedInspectorRow = { ...row, client, id: nextId++ };
    return { row: collected, size: rowSize(collected) };
  });
  const retained = prune([...state.entries, ...added], now, limits);
  const kept = new Set(retained.map((e) => e.row));
  return {
    appendedRows: added.map((e) => e.row).filter((r) => kept.has(r)),
    deletedRows: state.entries.map((e) => e.row).filter((r) => !kept.has(r)),
    state: makeState(retained, nextId),
  };
};

export const getPersistentInspectorLogRows = (
  state: PersistentInspectorLogState,
): CollectedInspectorRow[] => state.entries.map((e) => e.row);

export const getPersistentInspectorLogStats = (
  state: PersistentInspectorLogState,
): PersistentInspectorLogStats => ({
  oldestAt: state.entries.reduce<number | null>(
    (oldest, e) => (oldest === null ? e.row.at : Math.min(oldest, e.row.at)),
    null,
  ),
  rowCount: state.entries.length,
  totalSize: state.totalSize,
});

export const serializeInspectorLogsNdjson = (
  rows: CollectedInspectorRow[],
): string =>
  rows.length === 0
    ? ""
    : `${[...rows]
        .sort(byOrder)
        .map((r) => JSON.stringify(r))
        .join("\n")}\n`;
