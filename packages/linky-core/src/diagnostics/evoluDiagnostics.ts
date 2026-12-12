import {
  createConsole,
  createNativeConsoleOutput,
  sqliteQueryStringToSqliteQuery,
  type Console,
  type MutationOptions,
  type Query,
  type ReadonlyStore,
} from "@evolu/common";
import type { SyncState } from "@evolu/common/local-first";
import type { InspectorEvent } from "@linky-fit/linkstr";
import {
  linkyScopes,
  type LinkyScope,
  type LinkyStore,
  type StoreTrace,
} from "@linky-fit/linksync";
import type {
  EvoluDbTrace,
  LinkyEvolu,
  LinkyEvoluEvent,
} from "@linky-fit/linksync/evolu";
import { Duration, Effect, Option, Schema } from "effect";
import { readField } from "../utils/unknown";
import {
  diag,
  type DiagnosticsEntry,
  diagnosticsEnabled,
  diagnosticsNow,
  diagOnce,
  msSince,
  toDiagnosticValue,
} from "./diagnosticsLog";

export const evoluDiagnosticsConsole = (): Console | undefined => {
  if (!diagnosticsEnabled()) return undefined;
  const platform = createNativeConsoleOutput();
  return createConsole({
    level: "debug",
    output: {
      write: (entry) => {
        const [message, ...rest] = entry.args;
        diag("evolu.console", {
          method: entry.method,
          path: entry.path.join("/"),
          ...(typeof message === "string"
            ? { message, data: toDiagnosticValue(rest) }
            : { data: toDiagnosticValue(entry.args) }),
        });
        if (entry.method === "warn" || entry.method === "error") {
          platform.write(entry);
        }
      },
    },
  });
};

const errorType = (error: { readonly type: string } | null): string | null =>
  error?.type ?? null;

export const watchEvoluSync = (
  syncState: ReadonlyStore<SyncState | null>,
  name: string,
): void => {
  const seen = new Map<string, string>();
  const changed = (key: string, next: string): boolean => {
    if (seen.get(key) === next) return false;
    seen.set(key, next);
    return true;
  };
  const completed = new Set<string>();
  const check = () => {
    const state = syncState.get();
    if (state === null) return;
    const relayOf = new Map(state.transports.map((t) => [t.id, t.label]));
    for (const { id, label, connection } of state.transports) {
      const error =
        connection.type === "Connecting" ? null : errorType(connection.error);
      if (changed(`t:${id}`, `${connection.type}|${error}`)) {
        diag("sync.transport", { relay: label, state: connection.type, error });
      }
    }
    const tenant = state.tenants.find((t) => t.name === name);
    if (tenant === undefined) return;
    if (tenant.type === "Refused") {
      diagOnce(`refused:${name}`, "sync.tenantRefused", {
        error: tenant.error.type,
      });
      return;
    }
    for (const owner of tenant.owners) {
      if (owner.type !== "Writable") continue;
      for (const route of owner.routes) {
        const failure =
          route.type === "Pending" ? errorType(route.failure) : null;
        const skipped =
          route.type === "Complete" ? null : errorType(route.skippedError);
        const key = `r:${owner.ownerId}:${route.transportId}`;
        if (
          !changed(
            key,
            `${route.type}|${route.completeAt}|${failure}|${skipped}`,
          )
        ) {
          continue;
        }
        diag("sync.route", {
          owner: owner.ownerId,
          relay: relayOf.get(route.transportId) ?? route.transportId,
          route: route.type,
          completeAt: route.completeAt,
          failure,
          skipped,
        });
        if (route.completeAt !== null && !completed.has(owner.ownerId)) {
          completed.add(owner.ownerId);
          diag("sync.ownerFirstComplete", {
            owner: owner.ownerId,
            complete: completed.size,
            owners: tenant.owners.length,
          });
        }
      }
    }
  };
  syncState.subscribe(check);
  check();
};

interface QueryStats {
  loads: number;
  uncachedLoads: number;
  totalMs: number;
  maxMs: number;
  lastRows: number;
  subscriptions: number;
  fires: number;
}

type LinkyQuery = Parameters<LinkyEvolu["subscribeQuery"]>[0];

const queryStats = new Map<string, QueryStats>();
const subscribedQueries = new Map<LinkyQuery, number>();
const labels = new Map<string, string>();
const loadsPerSecond = Array.from({ length: 30 }, () => ({
  cached: 0,
  uncached: 0,
}));
let activeSubscriptions = 0;
let diagnosed: LinkyEvolu | null = null;

export const evoluQueryStats = (): Readonly<Record<string, QueryStats>> =>
  Object.fromEntries(queryStats);

const queryLabel = (query: Query): string => {
  const known = labels.get(query);
  if (known !== undefined) return known;
  const { sql } = sqliteQueryStringToSqliteQuery(query);
  const table = /from "([^"]+)"/.exec(sql)?.[1] ?? "?";
  const alias = /\) as "([^"]+)"\s*$/.exec(sql)?.[1] ?? "select";
  const filtered = /in \(select "id" from "[^"]+" where "([^"]+)"/.exec(
    sql,
  )?.[1];
  const label =
    alias === "copies" && filtered !== undefined
      ? `copiesWhere:${table}.${filtered}`
      : `${alias}:${table}`;
  labels.set(query, label);
  return label;
};

export const nameQuery = <Q extends Query>(query: Q, name: string): Q => {
  if (diagnosticsEnabled()) labels.set(query, name);
  return query;
};

const statsOf = (label: string): QueryStats => {
  let stats = queryStats.get(label);
  if (!stats) {
    stats = {
      loads: 0,
      uncachedLoads: 0,
      totalMs: 0,
      maxMs: 0,
      lastRows: 0,
      subscriptions: 0,
      fires: 0,
    };
    queryStats.set(label, stats);
  }
  return stats;
};

const recordLoad = (
  query: Query,
  startedAt: number,
  rows: number,
  uncached: boolean,
): void => {
  const label = queryLabel(query);
  const ms = msSince(startedAt);
  const stats = statsOf(label);
  stats.loads += 1;
  if (uncached) stats.uncachedLoads += 1;
  stats.totalMs += ms;
  stats.maxMs = Math.max(stats.maxMs, ms);
  stats.lastRows = rows;
  const second = loadsPerSecond[Math.floor(diagnosticsNow() / 1000)];
  if (second) second[uncached ? "uncached" : "cached"] += 1;
  if (stats.loads === 1) {
    diag("query.first", { query: label, rows, ms, uncached });
  } else if (ms >= 50) {
    diag("query.slow", { query: label, rows, ms, uncached, load: stats.loads });
  }
};

const observedMutation = (
  kind: string,
  table: string,
  options: MutationOptions | undefined,
): MutationOptions => {
  const startedAt = performance.now();
  const subscriptions = activeSubscriptions;
  const owner = options?.owner?.id ?? "app";
  return {
    ...options,
    onSuccess: () => {
      diag("evolu.mutation", {
        kind,
        table,
        owner,
        ms: msSince(startedAt),
        subscriptions,
      });
      options?.onSuccess?.();
    },
    onError: (error) => {
      diag("evolu.mutationFailed", {
        kind,
        table,
        owner,
        ms: msSince(startedAt),
        error: error.type,
      });
      options?.onError?.(error);
    },
  };
};

export const diagnoseEvolu = (evolu: LinkyEvolu): LinkyEvolu => {
  if (!diagnosticsEnabled()) return evolu;
  diagnosed = evolu;
  const overrides: Partial<LinkyEvolu> = {
    loadQuery: (query, options) => {
      const startedAt = performance.now();
      return evolu.loadQuery(query, options).then((rows) => {
        recordLoad(query, startedAt, rows.length, options?.cache === false);
        return rows;
      });
    },
    subscribeQuery: (query) => (listener) => {
      const label = queryLabel(query);
      const stats = statsOf(label);
      stats.subscriptions += 1;
      activeSubscriptions += 1;
      subscribedQueries.set(query, (subscribedQueries.get(query) ?? 0) + 1);
      const subscribedAt = performance.now();
      let fired = false;
      const unsubscribe = evolu.subscribeQuery(query)(() => {
        stats.fires += 1;
        if (!fired) {
          fired = true;
          diagOnce(`fire:${label}`, "query.firstFire", {
            query: label,
            msSinceSubscribe: msSince(subscribedAt),
          });
        }
        listener();
      });
      let subscribed = true;
      return () => {
        if (subscribed) {
          activeSubscriptions -= 1;
          const left = (subscribedQueries.get(query) ?? 1) - 1;
          if (left > 0) subscribedQueries.set(query, left);
          else subscribedQueries.delete(query);
        }
        subscribed = false;
        unsubscribe();
      };
    },
    insert: (t, v, o) =>
      evolu.insert(t, v, observedMutation("insert", String(t), o)),
    update: (t, v, o) =>
      evolu.update(t, v, observedMutation("update", String(t), o)),
    upsert: (t, v, o) =>
      evolu.upsert(t, v, observedMutation("upsert", String(t), o)),
    useOwner: (owner, transports) => {
      diag("evolu.useOwner", { owner: owner.id });
      const unuse = evolu.useOwner(owner, transports);
      return () => {
        diag("evolu.unuseOwner", { owner: owner.id });
        unuse();
      };
    },
    deleteOwner: (owner) => {
      const startedAt = performance.now();
      return evolu.deleteOwner(owner).then((result) => {
        diag("evolu.deleteOwner", {
          owner: owner.id,
          ms: msSince(startedAt),
          ok: result.ok,
        });
        return result;
      });
    },
  };
  const byName = new Map<PropertyKey, unknown>(Object.entries(overrides));
  return new Proxy(evolu, {
    get: (target, property, receiver): unknown =>
      byName.has(property)
        ? byName.get(property)
        : Reflect.get(target, property, receiver),
  });
};

const lastRowsRead = new Map<string, StoreTrace & { readonly at: number }>();
const lastDbRead = new Map<string, EvoluDbTrace & { readonly at: number }>();

export const diagLinksyncEvent = (event: LinkyEvoluEvent): void => {
  if (!diagnosticsEnabled()) return;
  if (event._tag === "Trace") {
    const at = performance.now();
    if (event.trace._tag === "RowsRead") {
      lastRowsRead.set(event.trace.table, { ...event.trace, at });
    }
    if (event.trace._tag === "Read") {
      lastDbRead.set(event.trace.table, { ...event.trace, at });
    }
    const { _tag, ...fields } = event.trace;
    diag(`trace.${_tag}`, fields);
    return;
  }
  const { _tag, ...fields } = event;
  diag(`linksync.${_tag}`, { data: toDiagnosticValue(fields) });
};

const relaysOf = (delivery: {
  readonly acceptedBy: ReadonlyArray<string>;
  readonly rejectedBy: ReadonlyArray<{ readonly relay: string }>;
}) => ({
  accepted: delivery.acceptedBy,
  rejected: delivery.rejectedBy.map(({ relay }) => relay),
});

export const diagLinkstrEvent = (event: InspectorEvent): void => {
  if (!diagnosticsEnabled()) return;
  switch (event._tag) {
    case "OperationSucceeded":
      diag("nostr.operation", {
        name: event.name,
        rumor: event.rumorId,
        client: event.clientId,
        recipientCopy: relaysOf(event.recipientCopy),
        selfCopy: event.selfCopy === null ? null : relaysOf(event.selfCopy),
      });
      return;
    case "OperationFailed":
      diag("nostr.operationFailed", {
        name: event.name,
        error: toDiagnosticValue(event.error),
      });
      return;
    case "WirePublished":
      diag("nostr.published", {
        wrap: event.wrapId,
        results: event.results.map(({ relay, accepted, detail }) => ({
          relay,
          accepted,
          detail,
        })),
      });
      return;
    case "WireFetched":
      diag("nostr.fetched", {
        relay: event.relay,
        events: event.events.length,
        detail: event.detail,
      });
      return;
    case "WireEventReceived":
      diag("nostr.received", {
        relay: event.relay,
        id: toDiagnosticValue(readField(event.event, "id")),
        kind: toDiagnosticValue(readField(event.event, "kind")),
      });
      return;
    case "InboxRouted":
      diag("nostr.inboxRouted", {
        wrap: event.wrapId,
        rumorKind: event.rumorKind,
        delivery: event.delivery,
        fact: toDiagnosticValue(readField(event.event, "_tag")),
      });
      return;
    case "InboxEventUnconfirmed":
      diag("nostr.inboxUnconfirmed", {
        wrap: event.wrapId,
        delivery: event.delivery,
        fact: event.eventTag,
        error: event.error,
      });
      return;
    case "InboxWrapDeduped":
      diag("nostr.inboxDeduped", { wrap: event.wrapId });
      return;
    case "InboxWalkGivenUp":
    case "WireSubscribed":
    case "WireSubscriptionEnded":
    case "WireRequestResent":
      diag(`nostr.${event._tag}`, { relay: event.relay });
      return;
    case "WirePlainPublished":
    case "PlainOperationSucceeded":
    case "ProfileWatchRouted":
      return;
  }
};

export const LINKY_SCOPES = Object.keys(linkyScopes).filter(
  (scope): scope is LinkyScope => Object.hasOwn(linkyScopes, scope),
);

export const diagStoreOpened = (store: LinkyStore, startedAt: number): void => {
  if (!diagnosticsEnabled()) return;
  diag("store.opened", {
    ms: msSince(startedAt),
    appOwner: store.appOwner.id,
    subscribed: store.subscribedOwners(),
  });
  void Effect.runPromise(
    Effect.forEach(LINKY_SCOPES, (scope) =>
      Effect.map(store.visibleShards(scope), (shards) => ({
        scope,
        shards: shards.map(({ index, owner }) => ({ index, owner: owner.id })),
      })),
    ),
  ).then((scopes) => diag("store.shards", { scopes }));
};

const liveReads = new Map<string, number>();
const LABEL_TABLES: Readonly<Record<string, string>> = {
  messages: "message",
  conversations: "conversation",
  contacts: "contact",
  reactions: "reaction",
  removedReactions: "reaction",
  unknownSenders: "unknownSenderMessage",
  transactions: "transaction",
};

export const diagLiveRead = (
  label: string,
  startedAt: number,
  value: unknown,
): void => {
  if (!diagnosticsEnabled()) return;
  const reads = (liveReads.get(label) ?? 0) + 1;
  liveReads.set(label, reads);
  const ms = msSince(startedAt);
  const table = LABEL_TABLES[label];
  const store = table === undefined ? undefined : lastRowsRead.get(table);
  const sql = table === undefined ? undefined : lastDbRead.get(table);
  const storeSplit =
    store?._tag === "RowsRead" && store.at >= startedAt
      ? {
          sqlRows: store.sqlRows,
          merged: store.merged,
          live: store.live,
          tombstones: store.merged - store.live,
          storeMs: store.ms,
          mergeMs: store.mergeMs,
          groupMs: ms - store.ms,
        }
      : {};
  const sqlSplit =
    sql?._tag === "Read" && sql.at >= startedAt
      ? { sqlMs: sql.queryMs, mapMs: sql.mapMs, uncached: sql.uncached }
      : {};
  diag(reads === 1 ? "read.first" : "read", {
    read: label,
    reads,
    rows: Array.isArray(value) ? value.length : null,
    ms,
    ...storeSplit,
    ...sqlSplit,
  });
};

export const diagEffect = <A, E>(
  ev: string,
  fields: Readonly<Record<string, unknown>>,
  effect: Effect.Effect<A, E>,
): Effect.Effect<A, E> =>
  diagnosticsEnabled()
    ? Effect.map(Effect.timed(effect), ([took, result]) => {
        diag(ev, { ...fields, ms: Math.round(Duration.toMillis(took)) });
        return result;
      })
    : effect;

const SerializedQuery = Schema.fromJsonString(
  Schema.Tuple([
    Schema.String,
    Schema.Array(Schema.Unknown),
    Schema.Array(Schema.Unknown),
  ]),
);
const decodeSerializedQuery = Schema.decodeUnknownOption(SerializedQuery);
const isLinkyQuery = (value: string): value is LinkyQuery =>
  Option.isSome(decodeSerializedQuery(value));

const planQueryOf = (query: LinkyQuery): LinkyQuery | null =>
  Option.match(decodeSerializedQuery(query), {
    onNone: () => null,
    onSome: ([sql, params, options]) => {
      const plan = JSON.stringify([
        `EXPLAIN QUERY PLAN ${sql}`,
        params,
        options,
      ]);
      return isLinkyQuery(plan) ? plan : null;
    },
  });

export const measureSubscribedQueries = async () => {
  const evolu = diagnosed;
  if (evolu === null) return null;
  const measured = [];
  for (const [query, subscribers] of subscribedQueries) {
    const startedAt = performance.now();
    const rows = await evolu.loadQuery(query, { cache: false }).then(
      (loaded) => loaded.length,
      () => null,
    );
    const ms = msSince(startedAt);
    const planQuery = planQueryOf(query);
    const plan = planQuery
      ? await evolu.loadQuery(planQuery, { cache: false }).then(
          (planRows) => planRows.map((row) => String(row.detail)),
          () => null,
        )
      : null;
    measured.push({ query: queryLabel(query), subscribers, rows, ms, plan });
  }
  return {
    queries: measured.length,
    subscribers: activeSubscriptions,
    totalMs: measured.reduce((total, { ms }) => total + ms, 0),
    measured: [...measured].sort((a, b) => b.ms - a.ms),
  };
};

const GATES: Readonly<
  Record<
    string,
    {
      readonly shown: (entry: DiagnosticsEntry) => boolean;
      readonly reason: string;
    }
  >
> = {
  "ui.hydrationGate": {
    shown: (e) => e.hydrated === false,
    reason: "a restored account waits for its first hydration (phones)",
  },
  "ui.laneMigrationGate": {
    shown: (e) => e.migrating === true,
    reason: "the device's first lane-to-shard migration run, up to 15 s",
  },
  "ui.evoluWaitBanner": {
    shown: (e) => e.shown === true,
    reason: "not hydrated 3 s after the device was online",
  },
  "ui.chat": {
    shown: (e) => e.state === "Loading",
    reason: "contacts or messages not read yet",
  },
  "boot.status": {
    shown: (e) => e.status !== "Booting" && e.status !== "Booted",
    reason: "boot waits on storage, a data move or another tab",
  },
};

export const gatesShown = (entries: ReadonlyArray<DiagnosticsEntry>) => {
  const shown: Array<{
    gate: string;
    shownAt: number;
    hiddenAt: number | null;
    reason: string;
    state: unknown;
  }> = [];
  const open = new Map<string, (typeof shown)[number]>();
  for (const entry of entries) {
    const gate = GATES[entry.ev];
    if (!gate) continue;
    const current = open.get(entry.ev);
    if (gate.shown(entry)) {
      if (current) continue;
      const opened = {
        gate: entry.ev,
        shownAt: entry.t,
        hiddenAt: null,
        reason: gate.reason,
        state: entry.status ?? entry.state ?? null,
      };
      open.set(entry.ev, opened);
      shown.push(opened);
    } else if (current) {
      current.hiddenAt = entry.t;
      open.delete(entry.ev);
    }
  }
  return shown;
};

export const bootQueueSummary = (entries: ReadonlyArray<DiagnosticsEntry>) =>
  loadsPerSecond.map(({ cached, uncached }, second) => {
    const consoleEvents = (message: string) =>
      entries.filter(
        (e) =>
          Math.floor(e.t / 1000) === second &&
          e.ev === "evolu.console" &&
          e.message === message,
      );
    const mutationBatches = consoleEvents("mutateBatch");
    const mutationChanges = mutationBatches.reduce((total, e) => {
      const count = Array.isArray(e.data)
        ? readField(e.data[0], "changeCount")
        : undefined;
      return total + (typeof count === "number" ? count : 0);
    }, 0);
    return {
      second,
      syncApplied: consoleEvents("requestApplySyncMessage").length,
      syncCreated: consoleEvents("requestCreateSyncMessages").length,
      queryBatches: consoleEvents("queryBatch").length,
      queriesCached: cached,
      queriesUncached: uncached,
      mutationBatches: mutationBatches.length,
      mutationChanges,
    };
  });

interface SyncTraffic {
  inFrames: number;
  inBytes: number;
  outFrames: number;
  outBytes: number;
}

export const evoluSyncTraffic = (
  entries: ReadonlyArray<DiagnosticsEntry>,
): Readonly<Record<string, SyncTraffic>> => {
  const traffic: Record<string, SyncTraffic> = {};
  for (const entry of entries) {
    if (entry.ev !== "evolu.console") continue;
    const incoming = entry.message === "transportProtocolMessage";
    if (!incoming && entry.message !== "sendProtocolMessage") continue;
    const frame: unknown = Array.isArray(entry.data)
      ? entry.data[0]
      : undefined;
    const owner = readField(frame, "ownerId");
    const bytes = readField(frame, "byteLength");
    if (typeof owner !== "string" || typeof bytes !== "number") continue;
    const sums = (traffic[owner] ??= {
      inFrames: 0,
      inBytes: 0,
      outFrames: 0,
      outBytes: 0,
    });
    if (incoming) {
      sums.inFrames += 1;
      sums.inBytes += bytes;
    } else {
      sums.outFrames += 1;
      sums.outBytes += bytes;
    }
  }
  return traffic;
};
