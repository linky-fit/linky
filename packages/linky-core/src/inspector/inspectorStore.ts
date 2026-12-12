import type { CollectedInspectorRow, InspectorRow } from "./inspectorRows";

export const INSPECTOR_MAX_ROWS = 5_000;
export const INSPECTOR_QUERY_DEFAULT_LIMIT = 500;

export interface InspectorQuery {
  channel?: string;
  client?: string;
  cursor?: number;
  limit?: number;
}

type InspectorStoreChange =
  | { kind: "append"; rows: CollectedInspectorRow[] }
  | { kind: "clear" };

export interface InspectorStore {
  append: (client: string, rows: InspectorRow[]) => CollectedInspectorRow[];
  clear: () => void;
  query: (query?: InspectorQuery) => {
    cursor: number;
    rows: CollectedInspectorRow[];
  };
  subscribe: (listener: (change: InspectorStoreChange) => void) => () => void;
}

export const createInspectorStore = (
  maxRows = INSPECTOR_MAX_ROWS,
): InspectorStore => {
  const rows: CollectedInspectorRow[] = [];
  const listeners = new Set<(change: InspectorStoreChange) => void>();
  let nextId = 1;

  return {
    append(client, incoming) {
      const appended = incoming.map(
        (row): CollectedInspectorRow => ({ ...row, id: nextId++, client }),
      );
      rows.push(...appended);
      if (rows.length > maxRows) rows.splice(0, rows.length - maxRows);
      if (appended.length > 0) {
        for (const listener of listeners) {
          listener({ kind: "append", rows: appended });
        }
      }
      return appended;
    },
    clear() {
      rows.length = 0;
      for (const listener of listeners) listener({ kind: "clear" });
    },
    query({ channel, client, cursor = 0, limit } = {}) {
      const matching = rows.filter(
        (r) =>
          r.id > cursor &&
          (channel === undefined || r.channel === channel) &&
          (client === undefined || r.client === client),
      );
      if (limit !== undefined && matching.length > limit) {
        const page = matching.slice(0, limit);
        return { rows: page, cursor: page[page.length - 1]?.id ?? cursor };
      }
      return { rows: matching, cursor: nextId - 1 };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};
