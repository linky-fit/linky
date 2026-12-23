import * as Evolu from "@evolu/common";
import type { ProtocolQuotaError, SyncState } from "@evolu/common/local-first";
import { messageScopes, type LinkyStore } from "@linky-fit/linksync";
import {
  LinkyEvoluSchema,
  syncStateQuotaErrors,
  type LinkyEvolu,
} from "@linky-fit/linksync/evolu";
import { useAtom, useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { base64 } from "@scure/base";
import { Effect } from "effect";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { reportAppLog } from "../../inspector/appLog";
import {
  getInspectorEmissionEnabled,
  reportInspectorRows,
} from "../../inspector/inspector";
import {
  evoluAtom,
  evoluRelaySettingsAtom,
  type OpenedEvolu,
} from "../../state/session/evolu";
import { reportShardsSubscribed } from "../../state/session/evoluInspector";
import {
  evoluDatabaseInfoAtom,
  evoluLastErrorAtom,
  evoluServerProbesReadyAtom,
  evoluServersAtom,
  type EvoluError,
  type EvoluServerStatus,
} from "../../state/session/evoluSettings";
import type { JsonValue } from "../../types/json";
import { decodeBase64Url } from "../../utils/base64";
import { normalizeLocale } from "../../utils/formatting";
import { isRecord } from "../../utils/unknown";

const createQuery = Evolu.createQueryBuilder(LinkyEvoluSchema);

const isJsonValue = (value: unknown): value is JsonValue => {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return true;
  }
  if (Array.isArray(value)) return value.every(isJsonValue);
  if (!isRecord(value)) return false;
  return Object.values(value).every(isJsonValue);
};

const toJsonValue = (value: unknown): JsonValue => {
  if (isJsonValue(value)) return value;
  if (value === undefined) return null;
  return String(value);
};

type EvoluQueryRow = Record<string, unknown>;

const readCount = (rows: ReadonlyArray<EvoluQueryRow>): number | null => {
  const count = rows[0]?.count;
  return typeof count === "number" && Number.isFinite(count) && count >= 0
    ? count
    : null;
};

const toByteArray = (value: unknown): number[] => {
  if (value instanceof Uint8Array) return Array.from(value);
  const entries = Array.isArray(value)
    ? value
    : isRecord(value)
      ? Object.values(value)
      : [];
  if (entries.some((entry) => typeof entry !== "number")) return [];
  const out: number[] = [];
  for (const entry of entries) {
    if (typeof entry === "number") out.push(entry);
  }
  return out;
};

const toJsonRows = (
  rows: ReadonlyArray<EvoluQueryRow>,
): Record<string, JsonValue>[] =>
  rows.flatMap((row) => {
    const normalized: Record<string, JsonValue> = {};
    for (const [key, value] of Object.entries(row)) {
      normalized[key] = toJsonValue(value);
    }
    return [normalized];
  });

const SCHEMA_TABLES = Object.keys(LinkyEvoluSchema);

export const rawQuery = <R extends Evolu.Row>(
  subquery: ReturnType<typeof Evolu.kyselySql<R>>,
  alias: string,
) => createQuery((db) => db.selectFrom(subquery.as(alias)).selectAll());

const createTableCountQuery = (table: string) =>
  rawQuery(
    Evolu.kyselySql<{
      count: number;
    }>`(select count(*) as count from ${Evolu.kyselySql.table(table)})`,
    "counts",
  );

const evoluHistoryCountQuery = rawQuery(
  Evolu.kyselySql<{
    count: number;
  }>`(select count(*) as count from "evolu_history")`,
  "history",
);

const createTableSampleQuery = (table: string, limit: number) =>
  rawQuery(
    Evolu.kyselySql<Evolu.Row>`(select * from ${Evolu.kyselySql.table(table)} limit ${limit})`,
    "rows",
  );

const createHistoryPageQuery = (limit: number, offset: number) =>
  rawQuery(
    Evolu.kyselySql<Evolu.Row>`(select * from "evolu_history" order by "timestamp" desc limit ${limit} offset ${offset})`,
    "history",
  );

const probeWebSocketConnection = (
  url: string,
  timeoutMs = 2500,
  signal?: AbortSignal,
): Promise<boolean> => {
  if (signal?.aborted) return Promise.resolve(false);

  return new Promise<boolean>((resolve) => {
    let ws: WebSocket | null = null;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined = undefined;

    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      try {
        ws?.close();
      } catch {
        // ignore
      }
      resolve(ok);
    };

    const onAbort = () => finish(false);
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      ws = new WebSocket(url);
    } catch {
      finish(false);
      return;
    }

    timer = setTimeout(() => finish(false), timeoutMs);

    ws.addEventListener("open", () => finish(true));
    ws.addEventListener("error", () => finish(false));
    ws.addEventListener("close", () => finish(false));
  });
};

/** The signed-in session's database with the run it opened on. */
export const useOpenedEvolu = (): OpenedEvolu => {
  const opened = useAtomValue(evoluAtom);
  if (opened === null) throw new Error("No Evolu database while signed out");
  return opened;
};

/** The signed-in session's database; only the authenticated shell renders this. */
export const useLinkyEvolu = (): LinkyEvolu => useOpenedEvolu().evolu;

export const forgetChatShards = async (store: LinkyStore) => {
  let forgotten;
  try {
    forgotten = (
      await Effect.runPromise(
        Effect.forEach(messageScopes, (scope) =>
          Effect.map(store.forget(scope), (shards) =>
            shards.map((shard) => ({
              ...shard,
              owner: store.shardOwner(scope, shard.index).id,
            })),
          ),
        ),
      )
    ).flat();
  } catch (error: unknown) {
    if (getInspectorEmissionEnabled()) {
      reportAppLog({
        tag: "evolu.shardsForgetFailed",
        summary: "Could not forget old chat shards locally",
        payload: {
          error: error instanceof Error ? error.message : String(error),
        },
      });
    }
    throw error;
  }
  if (getInspectorEmissionEnabled()) {
    reportInspectorRows([
      {
        at: Date.now(),
        channel: "evolu.sync",
        tag: "ShardsForgotten",
        summary: `Forgot ${forgotten.length} old chat shards locally`,
        links: { owner: forgotten.map(({ owner }) => owner) },
        payload: forgotten,
      },
    ]);
    reportShardsSubscribed(
      "forget",
      (await Effect.runPromise(store.syncOwners())).map((owner) => owner.id),
    );
  }
  return forgotten;
};

/** A relay's refusal to store more for one of the database's owners, from Evolu's sync state. */
const quotaError = (
  state: SyncState | null,
  name: string,
): ProtocolQuotaError | null =>
  syncStateQuotaErrors(state, name)[0]?.error ?? null;

/** Asks Evolu to resend every owner currently blocked on a relay quota error, without reloading. */
export const retryQuotaSync = (
  evolu: LinkyEvolu,
  state: SyncState | null,
): ReadonlyArray<Evolu.OwnerId> => {
  const owners = [
    ...new Set(
      syncStateQuotaErrors(state, evolu.name).map(({ ownerId }) => ownerId),
    ),
  ];
  for (const ownerId of owners) evolu.requestSync(ownerId);
  return owners;
};

/** Keeps `evoluLastErrorAtom` current and reports each error; mounted once by the shell. */
export const useEvoluLastError = (opts?: {
  logToConsole?: boolean;
}): EvoluError | null => {
  const logToConsole = opts?.logToConsole ?? false;
  const { evolu, run } = useOpenedEvolu();
  const [lastError, setLastError] = useAtom(evoluLastErrorAtom);

  useEffect(() => {
    const { evoluError, syncState } = run.deps;
    let last: EvoluError | null = null;
    const update = () => {
      const err = evoluError.get() ?? quotaError(syncState.get(), evolu.name);
      if (err === last) return;
      last = err;
      setLastError(err);
      if (!err) return;
      if (logToConsole) console.log("[linky][evolu] error", err.type);
      if (getInspectorEmissionEnabled()) {
        reportInspectorRows([
          {
            at: Date.now(),
            channel: "evolu.sync",
            tag: "EvoluError",
            summary: `Evolu reported ${err.type}`,
            links: "ownerId" in err ? { owner: err.ownerId } : {},
            payload: { type: err.type },
          },
        ]);
      }
    };
    update();
    const unsubscribes = [
      evoluError.subscribe(update),
      syncState.subscribe(update),
    ];
    return () => {
      for (const unsubscribe of unsubscribes) unsubscribe();
    };
  }, [evolu, run, logToConsole, setLastError]);

  return lastError;
};

/** Where the database file size cannot be read. */
const noDatabaseBytes = (): Promise<number> => Promise.resolve(0);

const getEvoluDatabaseInfo = async (
  evolu: LinkyEvolu,
  isCurrent: () => boolean,
  readDatabaseBytes: (evolu: LinkyEvolu) => Promise<number>,
): Promise<{
  bytes: number;
  tableCounts: Record<string, number | null>;
  historyCount: number | null;
}> => {
  const dbBytesPromise = readDatabaseBytes(evolu);

  const tableCountsPromise = (async () => {
    const out: Record<string, number | null> = {};
    for (const table of SCHEMA_TABLES) {
      if (!isCurrent()) break;
      try {
        const rows = await evolu.loadQuery(createTableCountQuery(table));
        out[table] = readCount(rows);
      } catch {
        out[table] = null;
      }
    }
    return out;
  })();

  // Count history entries (time travel mutations)
  const historyCountPromise = (async () => {
    try {
      const rows = await evolu.loadQuery(evoluHistoryCountQuery);
      return readCount(rows);
    } catch {
      return null;
    }
  })();

  const [bytes, tableCounts, historyCount] = await Promise.all([
    dbBytesPromise,
    tableCountsPromise,
    historyCountPromise,
  ]);

  return { bytes, tableCounts, historyCount };
};

const uint8ArrayToBase64 = (bytes: unknown): string =>
  base64.encode(Uint8Array.from(toByteArray(bytes)));

const timestampToMs = (timestampBytes: unknown): number | null => {
  const arr = toByteArray(timestampBytes);
  if (arr.length < 8) return null;

  try {
    let millis = 0;
    for (let i = 0; i < 6; i++) {
      millis = millis * 256 + arr[i];
    }
    return Number.isFinite(millis) && millis > 0 ? millis : null;
  } catch {
    return null;
  }
};

// Helper to convert timestamp bytes to readable date
// Evolu timestamp format: 16 bytes, hybrid logical clock (HLC)
// First 8 bytes: [millis (48 bits) + counter (16 bits)] in big-endian
// Reference: https://evolu.dev/docs/how-evolu-works
export const timestampToDate = (timestampBytes: unknown): string => {
  const millis = timestampToMs(timestampBytes);
  if (millis === null) return "";
  try {
    const date = new Date(millis);
    if (isNaN(date.getTime())) return "Invalid timestamp";
    return date.toLocaleString(normalizeLocale());
  } catch (err) {
    console.error("Timestamp conversion error:", err);
    return "Invalid timestamp";
  }
};

/** Row shape returned by loadEvoluHistoryData. */
export interface EvoluHistoryRow {
  table: string;
  column: string;
  id: string;
  value: JsonValue;
  timestamp: string;
  [key: string]: JsonValue;
}

export const subscribeEvoluHistoryMutationVersion = (
  evolu: LinkyEvolu,
  listener: () => void,
): (() => void) => evolu.subscribeQuery(evoluHistoryCountQuery)(listener);

export const loadEvoluHistoryData = async (
  evolu: LinkyEvolu,
  limit = 100,
  offset = 0,
): Promise<EvoluHistoryRow[]> => {
  try {
    const rows = await evolu.loadQuery(createHistoryPageQuery(limit, offset));
    const rawRows = toJsonRows(rows);
    const formattedRows: EvoluHistoryRow[] = rawRows.map((row) => ({
      ...row,
      table: String(row.table ?? ""),
      column: String(row.column ?? ""),
      ownerId: uint8ArrayToBase64(row.ownerId),
      id: uint8ArrayToBase64(row.id),
      value: toJsonValue(row.value),
      timestamp: timestampToDate(row.timestamp),
    }));
    return formattedRows;
  } catch (err) {
    console.error("Failed to load evolu_history:", err);
    return [];
  }
};

export const loadEvoluCurrentData = async (
  evolu: LinkyEvolu,
): Promise<Record<string, Record<string, JsonValue>[]>> => {
  const result: Record<string, Record<string, JsonValue>[]> = {};

  for (const table of SCHEMA_TABLES) {
    try {
      const rows = await evolu.loadQuery(createTableSampleQuery(table, 100));
      result[table] = toJsonRows(rows);
    } catch {
      result[table] = [];
    }
  }

  return result;
};

export const useEvoluDatabaseInfoState = (opts?: {
  enabled?: boolean;
  onError?: (err: unknown) => void;
  /** The database file's size on this platform; 0 where it cannot be read. */
  readDatabaseBytes?: (evolu: LinkyEvolu) => Promise<number>;
}) => {
  const enabled = opts?.enabled ?? true;
  const onError = opts?.onError;
  const readDatabaseBytes = opts?.readDatabaseBytes ?? noDatabaseBytes;
  const evolu = useLinkyEvolu();

  const [info, setInfo] = useAtom(evoluDatabaseInfoAtom);
  const [isBusy, setIsBusy] = useState(false);
  const refreshing = useRef(false);
  const refreshRequested = useRef(false);
  const refreshGeneration = useRef(0);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    refreshRequested.current = true;
    if (refreshing.current) return;
    refreshing.current = true;
    const generation = ++refreshGeneration.current;
    setIsBusy(true);
    try {
      do {
        refreshRequested.current = false;
        const next = await getEvoluDatabaseInfo(
          evolu,
          () => generation === refreshGeneration.current,
          readDatabaseBytes,
        );
        if (generation !== refreshGeneration.current) return;
        setInfo({ ...next, updatedAtMs: Date.now() });
      } while (refreshRequested.current);
    } catch (err) {
      if (generation === refreshGeneration.current) onError?.(err);
    } finally {
      if (generation === refreshGeneration.current) {
        refreshing.current = false;
        setIsBusy(false);
      }
    }
  }, [enabled, evolu, onError, readDatabaseBytes, setInfo]);

  useEffect(() => {
    if (!enabled) return;
    const cancelRefresh = () => {
      refreshGeneration.current += 1;
      refreshing.current = false;
      refreshRequested.current = false;
      setIsBusy(false);
    };
    const unsubscribe = subscribeEvoluHistoryMutationVersion(evolu, () => {
      void refresh();
    });
    void refresh();
    return () => {
      unsubscribe();
      cancelRefresh();
    };
  }, [enabled, evolu, refresh]);

  return {
    info,
    isBusy,
    refresh,
  } as const;
};

/** The device's Evolu relays and their last probe, with the edits Settings makes. */
export const useEvoluServers = () => {
  const evoluRelaySettings = useAtomValue(evoluRelaySettingsAtom);
  const [servers, setServers] = useAtom(evoluServersAtom);
  const canRunNetworkWork = useAtomValue(evoluServerProbesReadyAtom);

  const disabledLower = useMemo(() => {
    const s = new Set<string>();
    for (const u of servers.disabledUrls) s.add(u.toLowerCase());
    return s;
  }, [servers.disabledUrls]);

  const isOffline = useCallback(
    (url: string): boolean => disabledLower.has(url.toLowerCase()),
    [disabledLower],
  );

  const activeUrls = useMemo(
    () => servers.configuredUrls.filter((u) => !isOffline(u)),
    [isOffline, servers.configuredUrls],
  );

  const changeServers = useCallback(
    (apply: () => void) => {
      apply();
      setServers((current) => ({
        ...current,
        configuredUrls: [...evoluRelaySettings.configuredUrls()],
        disabledUrls: [...evoluRelaySettings.disabledUrls()],
        reloadRequired: true,
      }));
    },
    [evoluRelaySettings, setServers],
  );

  const setServerUrls = useCallback(
    (nextUrls: string[]) =>
      changeServers(() => {
        evoluRelaySettings.setUrls(nextUrls);
        if (getInspectorEmissionEnabled()) {
          reportAppLog({
            tag: "evolu.serversChanged",
            summary: "Updated Evolu servers; reload required",
            payload: {
              configuredUrls: evoluRelaySettings.configuredUrls(),
              activeUrls: evoluRelaySettings.activeUrls(),
            },
          });
        }
      }),
    [changeServers, evoluRelaySettings],
  );

  const setServerOffline = useCallback(
    (url: string, offline: boolean) =>
      changeServers(() => evoluRelaySettings.setDisabled(url, offline)),
    [changeServers, evoluRelaySettings],
  );

  const effectiveStatusByUrl = useMemo(() => {
    if (canRunNetworkWork) return servers.statusByUrl;

    const next = { ...servers.statusByUrl };
    for (const url of activeUrls) {
      next[url] = "disconnected";
    }
    return next;
  }, [activeUrls, canRunNetworkWork, servers.statusByUrl]);

  return {
    configuredUrls: servers.configuredUrls,
    activeUrls,
    statusByUrl: effectiveStatusByUrl,
    reloadRequired: servers.reloadRequired,
    setServerUrls,
    isOffline,
    isRecommended: evoluRelaySettings.isRecommended,
    setServerOffline,
  } as const;
};

/** Probes the active Evolu relays every 15 s while `enabled` is true. */
export const useEvoluServerProbes = (opts: {
  enabled?: boolean;
  probeIntervalMs?: number;
  probeTimeoutMs?: number;
  /** The device may do network work now; until then active relays show disconnected. */
  canRunNetworkWork: boolean;
}): void => {
  const enabled = opts.enabled ?? true;
  const probeIntervalMs = opts.probeIntervalMs ?? 15000;
  const probeTimeoutMs = opts.probeTimeoutMs ?? 3500;
  const { canRunNetworkWork } = opts;
  const { activeUrls } = useEvoluServers();
  const setServers = useAtomSet(evoluServersAtom);
  const setProbesReady = useAtomSet(evoluServerProbesReadyAtom);

  useEffect(() => {
    setProbesReady(canRunNetworkWork);
  }, [canRunNetworkWork, setProbesReady]);

  useEffect(() => {
    if (!enabled) return;
    if (activeUrls.length === 0) return;
    if (!canRunNetworkWork) return;

    const controller = new AbortController();
    const setStatusByUrl = (
      update: (
        prev: Readonly<Record<string, EvoluServerStatus>>,
      ) => Readonly<Record<string, EvoluServerStatus>>,
    ) =>
      setServers((current) => {
        const statusByUrl = update(current.statusByUrl);
        return statusByUrl === current.statusByUrl
          ? current
          : { ...current, statusByUrl };
      });

    let firstProbe = true;
    const run = async () => {
      const markAllChecking = firstProbe;
      firstProbe = false;
      // Show "checking" on the first probe after enabling so reopening settings
      // never displays a stale status from earlier; steady-state polls keep the
      // last status so unchanged relays don't re-render.
      setStatusByUrl((prev) => {
        const toMark = markAllChecking
          ? activeUrls.filter((url) => prev[url] !== "checking")
          : activeUrls.filter((url) => prev[url] === undefined);
        if (toMark.length === 0) return prev;
        const next = { ...prev };
        for (const url of toMark) next[url] = "checking";
        return next;
      });

      const results = await Promise.all(
        activeUrls.map(async (url) => {
          const ok = await probeWebSocketConnection(
            url,
            probeTimeoutMs,
            controller.signal,
          );
          return [url, ok] as const;
        }),
      );

      if (controller.signal.aborted) return;
      setStatusByUrl((prev) => {
        const changed = results.filter(
          ([url, ok]) => prev[url] !== (ok ? "connected" : "disconnected"),
        );
        if (changed.length === 0) return prev;
        const next = { ...prev };
        for (const [url, ok] of changed)
          next[url] = ok ? "connected" : "disconnected";
        return next;
      });
    };

    void run();
    const intervalId = setInterval(run, probeIntervalMs);
    return () => {
      controller.abort();
      clearInterval(intervalId);
    };
  }, [
    activeUrls,
    canRunNetworkWork,
    enabled,
    probeIntervalMs,
    probeTimeoutMs,
    setServers,
  ]);
};

const normalizeHistoryOwnerId = (value: string): string => {
  const bytes = decodeBase64Url(value);
  return bytes?.length ? base64.encode(bytes) : value.trim();
};

/** The history rows of the owners the device syncs, whose ids may be written in either base64 alphabet. */
export const historyRowsOfOwners = (
  rows: ReadonlyArray<EvoluHistoryRow>,
  syncOwnerIds: ReadonlyArray<string>,
): ReadonlyArray<EvoluHistoryRow> => {
  const allowed = new Set<string>();
  for (const ownerId of syncOwnerIds.map((id) => id.trim()).filter(Boolean)) {
    allowed.add(ownerId);
    allowed.add(normalizeHistoryOwnerId(ownerId));
  }
  if (allowed.size === 0) return [];
  return rows.filter((row) => {
    const ownerId = typeof row.ownerId === "string" ? row.ownerId : "";
    return allowed.has(normalizeHistoryOwnerId(ownerId) || ownerId.trim());
  });
};
