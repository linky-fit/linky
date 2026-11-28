export { ContactId, TransactionId } from "@linky-fit/linky-core/lib/evoluIds";
import * as Evolu from "@evolu/common";
import type { ProtocolQuotaError, SyncState } from "@evolu/common/local-first";
import {
  messageScopes,
  NonEmptyString100,
  type CashuOperationId,
  type CashuProofId,
  type LinkyStore,
  type NostrIdentityId,
} from "@linky-fit/linksync";
import {
  awaitDatabaseReady,
  type EvoluRun,
  type LinkyEvolu,
  LinkyEvoluSchema,
  normalizeEvoluRelayUrl,
  syncStateQuotaErrors,
} from "@linky-fit/linksync/evolu";
import { useAtom, useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import { Effect } from "effect";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDeferredOnlineReady } from "./hooks/useDeferredOnlineReady";
import type { JsonValue } from "@linky-fit/linky-core/types/json";
import { base64 } from "@scure/base";
import { writePendingEvoluWipe } from "./utils/storage";
import { reloadAfterWalletWork } from "./utils/pwaUpdate";
import { isRecord } from "@linky-fit/linky-core/utils/unknown";
import { getInspectorEmissionEnabled } from "@linky-fit/linky-core/inspector/inspector";
import { reportInspectorRows } from "@linky-fit/linky-core/inspector/inspector";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { reportShardsSubscribed } from "@linky-fit/linky-core/state/session/evoluInspector";
import {
  evoluAtom,
  evoluRelaySettingsAtom,
  type OpenedEvolu,
} from "./app/state/session/evolu";
import {
  evoluDatabaseInfoAtom,
  evoluLastErrorAtom,
  evoluServerProbesReadyAtom,
  evoluServersAtom,
} from "./app/state/session/evoluSettings";

export type EvoluServerStatus = "checking" | "connected" | "disconnected";
/** What blocks Evolu, or a relay that stores no more for the account. */
export type EvoluError = Evolu.EvoluError | ProtocolQuotaError;
export type EvoluErrorType = EvoluError["type"];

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

const rawQuery = <R extends Evolu.Row>(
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

export const normalizeEvoluServerUrl = normalizeEvoluRelayUrl;

const probeWebSocketConnection = (
  url: string,
  timeoutMs = 2500,
  signal?: AbortSignal,
): Promise<boolean> => {
  if (signal?.aborted) return Promise.resolve(false);

  return new Promise<boolean>((resolve) => {
    let ws: WebSocket | null = null;
    let done = false;
    let timer = 0;

    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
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

    timer = window.setTimeout(() => finish(false), timeoutMs);

    ws.addEventListener("open", () => finish(true));
    ws.addEventListener("error", () => finish(false));
    ws.addEventListener("close", () => finish(false));
  });
};

export type { CashuTokenId } from "@linky-fit/linksync/evolu";
export type { CashuOperationId, CashuProofId, NostrIdentityId };

/** The database schema, legacy lane tables included; see `LinkyEvoluSchema`. */
export const Schema = LinkyEvoluSchema;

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

/**
 * Resolves once the database answers an uncached query (which Evolu does only
 * after moving Evolu 7's data in) and rejects promptly if Evolu refuses the
 * database.
 */
export const probeLocalDatabase = (
  evolu: LinkyEvolu,
  run: EvoluRun,
): Promise<void> => awaitDatabaseReady(evolu, run.deps.evoluError);

export const ownerMetaAllQuery = createQuery((db) =>
  db.selectFrom("ownerMeta").selectAll(),
);
export const nostrIdentitiesAllQuery = createQuery((db) =>
  db.selectFrom("nostrIdentity").selectAll(),
);
export const cashuTokensAllQuery = createQuery((db) =>
  db.selectFrom("cashuToken").selectAll().orderBy("createdAt", "desc"),
);
export const cashuProofsAllQuery = createQuery((db) =>
  db.selectFrom("cashuProof").selectAll(),
);

const LEGACY_LANE_TABLES = [
  "contact",
  "nostrMessage",
  "nostrReaction",
  "cashuToken",
  "cashuProof",
  "cashuOperation",
  "transaction",
  "nostrIdentity",
  "ownerMeta",
];

/**
 * How many changes the lanes of `ownerIds` hold; it grows with every lane
 * write, local or synced, however old its timestamp. Proof state changes are
 * left out: the lane migration writes them itself, and the wallet learns a
 * spend from the mint.
 */
export const createLegacyChangeCountQuery = (
  ownerIds: ReadonlyArray<Evolu.OwnerId>,
) => {
  const sql = Evolu.kyselySql;
  const owners = sql.join(ownerIds.map(Evolu.ownerIdToOwnerIdBytes));
  return rawQuery(
    sql<{ changes: number }>`(select count(*) as changes
    from evolu_history
    where "ownerId" in (${owners})
      and "table" in (${sql.join(LEGACY_LANE_TABLES)})
      and not ("table" = 'cashuProof' and "column" in ('state', 'updatedAt')))`,
    "history",
  );
};

/** Every copy, in any owner, of a proof the lanes of `ownerIds` hold unspent. */
export const createLegacyUnspentProofCopiesQuery = (
  ownerIds: ReadonlyArray<Evolu.OwnerId>,
) =>
  createQuery((db) =>
    db
      .selectFrom("cashuProof")
      .select(["id", "ownerId", "state"])
      .where(
        "id",
        "in",
        db
          .selectFrom("cashuProof")
          .select("id")
          .where("ownerId", "in", ownerIds)
          .where((eb) =>
            eb.or([
              eb("state", "is", null),
              eb("state", "!=", NonEmptyString100.orThrow("spent")),
            ]),
          ),
      ),
  );
export const cashuOperationsAllQuery = createQuery((db) =>
  db.selectFrom("cashuOperation").selectAll(),
);
export const contactsAllQuery = createQuery((db) =>
  db.selectFrom("contact").selectAll(),
);
export const nostrMessagesAllQuery = createQuery((db) =>
  db.selectFrom("nostrMessage").selectAll(),
);
export const nostrReactionsAllQuery = createQuery((db) =>
  db.selectFrom("nostrReaction").selectAll(),
);
export const transactionsAllQuery = createQuery((db) =>
  db.selectFrom("transaction").selectAll(),
);
/** A row whose `updatedAt` falls back to `createdAt`, which Evolu leaves null until a later change. */
type LegacyRow<R extends { readonly createdAt: string }> = Omit<
  R,
  "updatedAt"
> & { readonly updatedAt: R["createdAt"] };

/** The rows of a legacy query, read fresh with `updatedAt` always set as the lane migration reads it. */
export const loadLegacyRows = async <
  R extends Evolu.Row & {
    readonly createdAt: Evolu.DateIso;
    readonly updatedAt: Evolu.DateIso | null;
  },
>(
  evolu: LinkyEvolu,
  query: Evolu.Query<typeof LinkyEvoluSchema, R>,
): Promise<ReadonlyArray<LegacyRow<R>>> =>
  (await evolu.loadQuery(query, { cache: false })).map((row) => ({
    ...row,
    updatedAt: row.updatedAt ?? row.createdAt,
  }));

/** A `contact` row with its legacy chat columns; read only by the lane migration. */
export type LegacyContactRow = LegacyRow<typeof contactsAllQuery.Row>;
export type NostrMessageRow = LegacyRow<typeof nostrMessagesAllQuery.Row>;
export type NostrReactionRow = LegacyRow<typeof nostrReactionsAllQuery.Row>;
export type TransactionRow = LegacyRow<typeof transactionsAllQuery.Row>;
export type CashuTokenRow = LegacyRow<typeof cashuTokensAllQuery.Row>;
export type CashuProofRow = LegacyRow<typeof cashuProofsAllQuery.Row>;
export type CashuOperationRow = LegacyRow<typeof cashuOperationsAllQuery.Row>;
export type OwnerMetaRow = LegacyRow<typeof ownerMetaAllQuery.Row>;
export type NostrIdentityRow = LegacyRow<typeof nostrIdentitiesAllQuery.Row>;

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

const getEvoluDatabaseInfo = async (
  evolu: LinkyEvolu,
  isCurrent: () => boolean,
): Promise<{
  bytes: number;
  tableCounts: Record<string, number | null>;
  historyCount: number | null;
}> => {
  const dbBytesPromise = (async () => {
    try {
      const root = await navigator.storage?.getDirectory?.();
      if (!root) return 0;

      const expectedDir = `.${evolu.name}`;

      let totalSize = 0;
      for await (const [name, handle] of root.entries()) {
        if (name === expectedDir && handle.kind === "directory") {
          for await (const [sub, subH] of handle.entries()) {
            if (sub === ".opaque" && subH.kind === "directory") {
              let maxSize = 0;
              for await (const [, fileH] of subH.entries()) {
                if (fileH.kind === "file") {
                  const f = await fileH.getFile();
                  if (f.size > maxSize) maxSize = f.size;
                }
              }
              totalSize = maxSize; // Take only the largest file (main SQLite)
            }
          }
          break;
        }
      }
      return totalSize;
    } catch {
      return 0;
    }
  })();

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
const timestampToDate = (timestampBytes: unknown): string => {
  const millis = timestampToMs(timestampBytes);
  if (millis === null) return "";
  try {
    const date = new Date(millis);
    if (isNaN(date.getTime())) return "Invalid timestamp";
    return date.toLocaleString("cs-CZ");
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

/** Marks a local database wipe for this account on the next boot and reloads once wallet work settles. */
export const useWipeEvoluStorage = (): (() => Promise<void>) => {
  const { evolu, memoryOnly } = useOpenedEvolu();
  return useCallback(async () => {
    if (!memoryOnly && !writePendingEvoluWipe(evolu.appOwner.id)) {
      throw new Error("Could not persist pending local storage wipe");
    }
    reloadAfterWalletWork();
  }, [evolu, memoryOnly]);
};

export const useEvoluDatabaseInfoState = (opts?: {
  enabled?: boolean;
  onError?: (err: unknown) => void;
}) => {
  const enabled = opts?.enabled ?? true;
  const onError = opts?.onError;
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
  }, [enabled, evolu, onError, setInfo]);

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
export const useEvoluServerProbes = (opts?: {
  enabled?: boolean;
  probeIntervalMs?: number;
  probeTimeoutMs?: number;
}): void => {
  const enabled = opts?.enabled ?? true;
  const probeIntervalMs = opts?.probeIntervalMs ?? 15000;
  const probeTimeoutMs = opts?.probeTimeoutMs ?? 3500;
  const canRunNetworkWork = useDeferredOnlineReady();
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
    const intervalId = window.setInterval(run, probeIntervalMs);
    return () => {
      controller.abort();
      window.clearInterval(intervalId);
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
