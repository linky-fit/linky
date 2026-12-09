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

/**
 * Evolu's own console at `debug`, written into the diagnostics log. On the web
 * Evolu forwards its workers' entries to it, so socket, protocol and SQLite
 * driver events of the Db and Shared workers land here too. Warnings and
 * errors still reach the platform console. Undefined while diagnostics are off.
 */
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
        if (entry.method === "warn" || entry.method === "error")
          platform.write(entry);
      },
    },
  });
};

const errorType = (error: { readonly type: string } | null): string | null =>
  error?.type ?? null;

/**
 * Logs each change of a relay connection and of every owner's sync route:
 * each finished round (`completeAt`), failure (quota included) and skipped
 * change, and the first finished round per owner.
 */
export const watchEvoluSync = (
  syncState: ReadonlyStore<SyncState | null>,
  name: string,
): void => {
  const seen = new Map<string, string>();
  const changed = (key: string, state: string): boolean => {
    if (seen.get(key) === state) return false;
    seen.set(key, state);
    return true;
  };
  const completed = new Set<string>();
  const check = () => {
    const state = syncState.get();
    if (state === null) return;
    const relayOf = new Map(state.transports.map((t) => [t.id, t.label]));
    for (const transport of state.transports) {
      const error =
        transport.connection.type === "Connecting"
          ? null
          : errorType(transport.connection.error);
      if (
        changed(
          `transport:${transport.id}`,
          `${transport.connection.type}|${error}`,
        )
      )
        diag("sync.transport", {
          relay: transport.label,
          state: transport.connection.type,
          error,
        });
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
        if (
          !changed(
            `route:${owner.ownerId}:${route.transportId}`,
            `${route.type}|${route.completeAt}|${failure}|${skipped}`,
          )
        )
          continue;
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

/** Per query label: loads with their time, subscriptions and how often they fired. */
interface QueryStats {
  loads: number;
  uncachedLoads: number;
  totalMs: number;
  maxMs: number;
  lastRows: number;
  subscriptions: number;
  fires: number;
}

const queryStats = new Map<string, QueryStats>();
let activeSubscriptions = 0;
/** The queries subscribed now, with how many subscribers each has; Evolu re-runs each once per mutation. */
type LinkyQuery = Parameters<LinkyEvolu["subscribeQuery"]>[0];
const subscribedQueries = new Map<LinkyQuery, number>();
let diagnosed: LinkyEvolu | null = null;

export const evoluQueryStats = (): Readonly<Record<string, QueryStats>> =>
  Object.fromEntries(queryStats);

const SLOW_QUERY_MS = 50;
const labels = new Map<string, string>();

/**
 * `<alias>:<first table>` from a query's SQL, such as `tableChange:message`,
 * `copiesWhere:cashuProof.state` or `select:contact`, unless `nameQuery` named it.
 */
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

/** Gives a query its name in the log, for queries whose SQL says too little. */
export const nameQuery = <Q extends Query>(query: Q, name: string): Q => {
  if (diagnosticsEnabled()) labels.set(query, name);
  return query;
};

/** Query loads per second since start, for the first 30 s. */
const BOOT_SECONDS = 30;
const loadsPerSecond = Array.from({ length: BOOT_SECONDS }, () => ({
  cached: 0,
  uncached: 0,
}));

const statsOf = (label: string): QueryStats => {
  const known = queryStats.get(label);
  if (known !== undefined) return known;
  const fresh: QueryStats = {
    loads: 0,
    uncachedLoads: 0,
    totalMs: 0,
    maxMs: 0,
    lastRows: 0,
    subscriptions: 0,
    fires: 0,
  };
  queryStats.set(label, fresh);
  return fresh;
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
  if (second !== undefined)
    if (uncached) second.uncached += 1;
    else second.cached += 1;
  if (stats.loads === 1)
    diag("query.first", { query: label, rows, ms, uncached });
  else if (ms >= SLOW_QUERY_MS)
    diag("query.slow", { query: label, rows, ms, uncached, load: stats.loads });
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

/**
 * The database with its queries, mutations and owner registrations timed into
 * the diagnostics log; every call still goes to Evolu unchanged. The instance
 * itself while diagnostics are off.
 */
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
    insert: (table, values, options) =>
      evolu.insert(
        table,
        values,
        observedMutation("insert", String(table), options),
      ),
    update: (table, values, options) =>
      evolu.update(
        table,
        values,
        observedMutation("update", String(table), options),
      ),
    upsert: (table, values, options) =>
      evolu.upsert(
        table,
        values,
        observedMutation("upsert", String(table), options),
      ),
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

/** The last store and SQLite read of each table, which a labelled read borrows its split from. */
const lastRowsRead = new Map<string, StoreTrace & { readonly at: number }>();
const lastDbRead = new Map<string, EvoluDbTrace & { readonly at: number }>();

const diagTrace = (trace: StoreTrace | EvoluDbTrace): void => {
  const at = performance.now();
  if (trace._tag === "RowsRead")
    lastRowsRead.set(trace.table, { ...trace, at });
  if (trace._tag === "Read") lastDbRead.set(trace.table, { ...trace, at });
  const { _tag, ...fields } = trace;
  diag(`trace.${_tag}`, fields);
};

/** Writes a linksync event into the log, with its owner ids for correlation. */
export const diagLinksyncEvent = (event: LinkyEvoluEvent): void => {
  if (!diagnosticsEnabled()) return;
  if (event._tag === "Trace") {
    diagTrace(event.trace);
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

/** Writes the ids, relays and outcomes of a linkstr event into the log, never its content. */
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

/** Logs the opened store: how long opening took, the owners it syncs and each scope's visible shards. */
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

/** The table each labelled read merges, so it can borrow that table's store and SQLite split. */
const LABEL_TABLES: Readonly<Record<string, string>> = {
  messages: "message",
  conversations: "conversation",
  contacts: "contact",
  reactions: "reaction",
  removedReactions: "reaction",
  unknownSenders: "unknownSenderMessage",
  transactions: "transaction",
};

/** The table's store and SQLite read when one ran inside this read, split into SQL, mapping and merge time. */
const splitOf = (table: string | undefined, startedAt: number) => {
  const store = table === undefined ? undefined : lastRowsRead.get(table);
  const sql = table === undefined ? undefined : lastDbRead.get(table);
  return {
    ...(store?._tag === "RowsRead" && store.at >= startedAt
      ? {
          sqlRows: store.sqlRows,
          merged: store.merged,
          live: store.live,
          tombstones: store.merged - store.live,
          storeMs: store.ms,
          mergeMs: store.mergeMs,
        }
      : {}),
    ...(sql?._tag === "Read" && sql.at >= startedAt
      ? { sqlMs: sql.queryMs, mapMs: sql.mapMs, uncached: sql.uncached }
      : {}),
  };
};

/**
 * Logs every store read behind a screen: rows it returned and its time, and
 * when the read went through the store's merge, the SQLite round trip, row
 * mapping and merge times and rows before and after the merge. `groupMs` is
 * what the repository spent after the store.
 */
export const diagLiveRead = (
  label: string,
  startedAt: number,
  value: unknown,
): void => {
  if (!diagnosticsEnabled()) return;
  const reads = (liveReads.get(label) ?? 0) + 1;
  liveReads.set(label, reads);
  const ms = msSince(startedAt);
  const split = splitOf(LABEL_TABLES[label], startedAt);
  diag(reads === 1 ? "read.first" : "read", {
    read: label,
    reads,
    rows: Array.isArray(value) ? value.length : null,
    ms,
    ...split,
    ...(split.storeMs === undefined ? {} : { groupMs: ms - split.storeMs }),
  });
};

/** Runs `effect` and, while diagnostics record, logs its duration as `ev`. */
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

/** Evolu's serialized query: `[sql, parameters, options]`. */
const SerializedQuery = Schema.fromJsonString(
  Schema.Tuple([
    Schema.String,
    Schema.Array(Schema.Unknown),
    Schema.Array(Schema.Unknown),
  ]),
);

// A query is its serialized form; Evolu runs any well-formed one as given.
const isLinkyQuery = (value: string): value is LinkyQuery =>
  Option.isSome(Schema.decodeUnknownOption(SerializedQuery)(value));

const planQueryOf = (query: LinkyQuery): LinkyQuery | null =>
  Option.match(Schema.decodeUnknownOption(SerializedQuery)(query), {
    onNone: () => null,
    onSome: ([sql, parameters, options]) => {
      const plan = JSON.stringify([
        `EXPLAIN QUERY PLAN ${sql}`,
        parameters,
        options,
      ]);
      return isLinkyQuery(plan) ? plan : null;
    },
  });

/**
 * Runs every query subscribed now once uncached, with its query plan, so the
 * cost of the re-run each mutation pays is visible per query. SQL parameters
 * are neither run nor logged elsewhere: only labels, times, row counts and plans.
 */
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

/** The screens that hold the app back, as `useDiagnosticsState` logs them, with why each shows. */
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
    shown: (entry) => entry.hydrated === false,
    reason: "a restored account waits for its first hydration (phones)",
  },
  "ui.laneMigrationGate": {
    shown: (entry) => entry.migrating === true,
    reason: "the device's first lane-to-shard migration run, up to 15 s",
  },
  "ui.evoluWaitBanner": {
    shown: (entry) => entry.shown === true,
    reason: "not hydrated 3 s after the device was online",
  },
  "ui.chat": {
    shown: (entry) => entry.state === "Loading",
    reason: "contacts or messages not read yet",
  },
  "boot.status": {
    shown: (entry) => entry.status !== "Booting" && entry.status !== "Booted",
    reason: "boot waits on storage, a data move or another tab",
  },
};

/** Each time a gate screen showed in this run: when, until when, and why. */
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
    if (gate === undefined) continue;
    const current = open.get(entry.ev);
    if (gate.shown(entry)) {
      if (current !== undefined) continue;
      const opened = {
        gate: entry.ev,
        shownAt: entry.t,
        hiddenAt: null,
        reason: gate.reason,
        state: entry.status ?? entry.state ?? null,
      };
      open.set(entry.ev, opened);
      shown.push(opened);
    } else if (current !== undefined) {
      current.hiddenAt = entry.t;
      open.delete(entry.ev);
    }
  }
  return shown;
};

/**
 * Per second of the first 30, what competed for Evolu: sync messages applied
 * and created (Evolu's console), queries loaded cached and uncached, and
 * mutation batches with their changes.
 */
export const bootQueueSummary = (entries: ReadonlyArray<DiagnosticsEntry>) =>
  loadsPerSecond.map(({ cached, uncached }, second) => {
    const inSecond = entries.filter(
      (entry) => Math.floor(entry.t / 1000) === second,
    );
    const console = (message: string) =>
      inSecond.filter(
        (entry) => entry.ev === "evolu.console" && entry.message === message,
      );
    const changes = console("mutateBatch").reduce((total, entry) => {
      const data = entry.data;
      const count: unknown = Array.isArray(data)
        ? readField(data[0], "changeCount")
        : undefined;
      return total + (typeof count === "number" ? count : 0);
    }, 0);
    return {
      second,
      syncApplied: console("requestApplySyncMessage").length,
      syncCreated: console("requestCreateSyncMessages").length,
      queryBatches: console("queryBatch").length,
      queriesCached: cached,
      queriesUncached: uncached,
      mutationBatches: console("mutateBatch").length,
      mutationChanges: changes,
    };
  });

interface SyncTraffic {
  inFrames: number;
  inBytes: number;
  outFrames: number;
  outBytes: number;
}

/** Protocol frames and bytes per owner, summed from Evolu's `transportProtocolMessage` (in) and `sendProtocolMessage` (out) entries. */
export const evoluSyncTraffic = (
  entries: ReadonlyArray<DiagnosticsEntry>,
): Readonly<Record<string, SyncTraffic>> => {
  const traffic: Record<string, SyncTraffic> = {};
  for (const entry of entries) {
    if (entry.ev !== "evolu.console") continue;
    const incoming = entry.message === "transportProtocolMessage";
    if (!incoming && entry.message !== "sendProtocolMessage") continue;
    const data = entry.data;
    const frame: unknown = Array.isArray(data) ? data[0] : undefined;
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
