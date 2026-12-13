import * as Commo from "@evolu/common";
import * as Local from "@evolu/common/local-first";
import type { InspectorEvent } from "@linky-fit/linkstr";
import * as Lsync from "@linky-fit/linksync";
import * as Evolu from "@linky-fit/linksync/evolu";
import { Duration, Effect, Option, Schema } from "effect";
import * as LMig from "./lib/migrations";
import { OUTBOX_STORAGE_KEY } from "./lib/misc";
import type { KeyValuePort } from "./platform";
import { isRecord, readField } from "./utils";
export const EVOLU_DIAGNOSTICS_STORAGE_KEY = "linky.evoluDiagnostics";
export interface DiagnosticsEntry {
  readonly t: number;
  readonly at: number;
  readonly ev: string;
  readonly [field: string]: unknown;
}
const MAX_ENTRIES = 200_000;
const SECRET_FIELD = /secret|nsec|mnemonic|seed|priv|key|token|proof/i;
const run = Effect.runPromise;
let enabled = false;
let origin = 0;
let dropped = 0;
const entries: DiagnosticsEntry[] = [];
const onceKeys = new Set<string>();
export const startDiagnostics = (on: boolean, startedAt = origin): void => {
  enabled = on;
  origin = startedAt;
};
export const diagnosticsEnabled = (): boolean => enabled;
export const diagnosticsNow = (): number =>
  Math.round(performance.now() - origin);
export const msSince = (t0: number): number =>
  Math.round(performance.now() - t0);
export const diag = (
  ev: string,
  fields: Readonly<Record<string, unknown>> = {},
): void => {
  if (!enabled) return;
  if (entries.length >= MAX_ENTRIES) dropped += entries.splice(0, 1_000).length;
  entries.push({ t: diagnosticsNow(), at: Date.now(), ev, ...fields });
};
export const diagOnce = (
  key: string,
  ev: string,
  fields: Readonly<Record<string, unknown>> = {},
): void => {
  if (!enabled || onceKeys.has(key)) return;
  onceKeys.add(key);
  diag(ev, fields);
};
export const diagnosticsEntries = (): {
  readonly entries: ReadonlyArray<DiagnosticsEntry>;
  readonly dropped: number;
} => ({ entries, dropped });
export const toDiagnosticValue = (v: unknown, depth = 0): unknown => {
  if (v === null || typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string")
    return v.length > 200 ? `${v.slice(0, 200)}…(${v.length})` : v;
  if (v instanceof Uint8Array) return { bytes: v.byteLength };
  if (v instanceof Error) return { name: v.name, message: v.message };
  if (depth >= 4) return "[depth]";
  if (Array.isArray(v))
    return v.slice(0, 50).map((x) => toDiagnosticValue(x, depth + 1));
  if (!isRecord(v)) return typeof v;
  return Object.fromEntries(
    Object.entries(v)
      .filter(([f]) => !SECRET_FIELD.test(f))
      .slice(0, 50)
      .map(([f, x]) => [f, toDiagnosticValue(x, depth + 1)]),
  );
};
export const evoluDiagnosticsConsole = (): Commo.Console | undefined => {
  if (!enabled) return undefined;
  const platform = Commo.createNativeConsoleOutput();
  return Commo.createConsole({
    level: "debug",
    output: {
      write: (e) => {
        const [msg, ...rest] = e.args;
        const body =
          typeof msg === "string"
            ? { message: msg, data: toDiagnosticValue(rest) }
            : { data: toDiagnosticValue(e.args) };
        diag("evolu.console", {
          method: e.method,
          path: e.path.join("/"),
          ...body,
        });
        if (e.method === "warn" || e.method === "error") platform.write(e);
      },
    },
  });
};
const errType = (e: { readonly type: string } | null) => e?.type ?? null;
const connErr = (c: Local.SyncState["transports"][number]["connection"]) =>
  c.type === "Connecting" ? null : errType(c.error);
type WritableRoute = Extract<
  Extract<
    Local.SyncState["tenants"][number],
    { type: "Active" }
  >["owners"][number],
  { type: "Writable" }
>["routes"][number];
const routeErrs = (r: WritableRoute) => ({
  failure: r.type === "Pending" ? errType(r.failure) : null,
  skipped: r.type === "Complete" ? null : errType(r.skippedError),
});
export const watchEvoluSync = (
  syncState: Commo.ReadonlyStore<Local.SyncState | null>,
  name: string,
): void => {
  const seen = new Map<string, string>();
  const changed = (k: string, next: string) =>
    seen.get(k) === next ? false : (seen.set(k, next), true);
  const done = new Set<string>();
  const check = () => {
    const st = syncState.get();
    if (st === null) return;
    const relayOf = new Map(st.transports.map((t) => [t.id, t.label]));
    for (const { id, label, connection } of st.transports) {
      const error = connErr(connection);
      if (changed(`t:${id}`, `${connection.type}|${error}`))
        diag("sync.transport", { relay: label, state: connection.type, error });
    }
    const tenant = st.tenants.find((t) => t.name === name);
    if (!tenant) return;
    if (tenant.type === "Refused")
      return diagOnce(`refused:${name}`, "sync.tenantRefused", {
        error: tenant.error.type,
      });
    for (const owner of tenant.owners) {
      if (owner.type !== "Writable") continue;
      for (const r of owner.routes) {
        const errs = routeErrs(r);
        const key = `r:${owner.ownerId}:${r.transportId}`;
        const sig = `${r.type}|${r.completeAt}|${errs.failure}|${errs.skipped}`;
        if (!changed(key, sig)) continue;
        const relay = relayOf.get(r.transportId) ?? r.transportId;
        diag("sync.route", {
          owner: owner.ownerId,
          relay,
          route: r.type,
          completeAt: r.completeAt,
          ...errs,
        });
        if (r.completeAt !== null && !done.has(owner.ownerId)) {
          done.add(owner.ownerId);
          diag("sync.ownerFirstComplete", {
            owner: owner.ownerId,
            complete: done.size,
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
type LinkyQuery = Parameters<Evolu.LinkyEvolu["subscribeQuery"]>[0];
const queryStats = new Map<string, QueryStats>();
const subscribedQueries = new Map<LinkyQuery, number>();
const labels = new Map<string, string>();
const loadsPerSecond = Array.from({ length: 30 }, () => ({
  cached: 0,
  uncached: 0,
}));
let activeSubs = 0;
let diagnosed: Evolu.LinkyEvolu | null = null;
export const evoluQueryStats = (): Readonly<Record<string, QueryStats>> =>
  Object.fromEntries(queryStats);
const queryLabel = (q: Commo.Query): string => {
  const known = labels.get(q);
  if (known !== undefined) return known;
  const { sql } = Commo.sqliteQueryStringToSqliteQuery(q);
  const table = /from "([^"]+)"/.exec(sql)?.[1] ?? "?";
  const alias = /\) as "([^"]+)"\s*$/.exec(sql)?.[1] ?? "select";
  const filt = /in \(select "id" from "[^"]+" where "([^"]+)"/.exec(sql)?.[1];
  const label =
    alias === "copies" && filt !== undefined
      ? `copiesWhere:${table}.${filt}`
      : `${alias}:${table}`;
  labels.set(q, label);
  return label;
};
export const nameQuery = <Q extends Commo.Query>(query: Q, name: string): Q => {
  if (enabled) labels.set(query, name);
  return query;
};
const statsOf = (label: string): QueryStats => {
  let s = queryStats.get(label);
  if (!s) {
    s = {
      loads: 0,
      uncachedLoads: 0,
      totalMs: 0,
      maxMs: 0,
      lastRows: 0,
      subscriptions: 0,
      fires: 0,
    };
    queryStats.set(label, s);
  }
  return s;
};
const recordLoad = (
  q: Commo.Query,
  t0: number,
  rows: number,
  uncached: boolean,
) => {
  const query = queryLabel(q);
  const ms = msSince(t0);
  const s = statsOf(query);
  s.loads += 1;
  if (uncached) s.uncachedLoads += 1;
  s.totalMs += ms;
  s.maxMs = Math.max(s.maxMs, ms);
  s.lastRows = rows;
  const sec = loadsPerSecond[Math.floor(diagnosticsNow() / 1000)];
  if (sec) sec[uncached ? "uncached" : "cached"] += 1;
  if (s.loads === 1) diag("query.first", { query, rows, ms, uncached });
  else if (ms >= 50)
    diag("query.slow", { query, rows, ms, uncached, load: s.loads });
};
const obsMut = (
  kind: string,
  table: string,
  opts: Commo.MutationOptions | undefined,
): Commo.MutationOptions => {
  const t0 = performance.now();
  const subscriptions = activeSubs;
  const owner = opts?.owner?.id ?? "app";
  return {
    ...opts,
    onSuccess: () => {
      diag("evolu.mutation", {
        kind,
        table,
        owner,
        ms: msSince(t0),
        subscriptions,
      });
      opts?.onSuccess?.();
    },
    onError: (e) => {
      diag("evolu.mutationFailed", {
        kind,
        table,
        owner,
        ms: msSince(t0),
        error: e.type,
      });
      opts?.onError?.(e);
    },
  };
};
export const diagnoseEvolu = (evolu: Evolu.LinkyEvolu): Evolu.LinkyEvolu => {
  if (!enabled) return evolu;
  diagnosed = evolu;
  const overrides: Partial<Evolu.LinkyEvolu> = {
    loadQuery: (q, o) => {
      const t0 = performance.now();
      return evolu.loadQuery(q, o).then((rows) => {
        recordLoad(q, t0, rows.length, o?.cache === false);
        return rows;
      });
    },
    subscribeQuery: (q) => (listener) => {
      const label = queryLabel(q);
      const s = statsOf(label);
      s.subscriptions += 1;
      activeSubs += 1;
      subscribedQueries.set(q, (subscribedQueries.get(q) ?? 0) + 1);
      const t0 = performance.now();
      let fired = false;
      const unsub = evolu.subscribeQuery(q)(() => {
        s.fires += 1;
        if (!fired) {
          fired = true;
          diagOnce(`fire:${label}`, "query.firstFire", {
            query: label,
            msSinceSubscribe: msSince(t0),
          });
        }
        listener();
      });
      let live = true;
      return () => {
        if (live) {
          activeSubs -= 1;
          const left = (subscribedQueries.get(q) ?? 1) - 1;
          if (left > 0) subscribedQueries.set(q, left);
          else subscribedQueries.delete(q);
        }
        live = false;
        unsub();
      };
    },
    insert: (t, v, o) => evolu.insert(t, v, obsMut("insert", String(t), o)),
    update: (t, v, o) => evolu.update(t, v, obsMut("update", String(t), o)),
    upsert: (t, v, o) => evolu.upsert(t, v, obsMut("upsert", String(t), o)),
    useOwner: (owner, transports) => {
      diag("evolu.useOwner", { owner: owner.id });
      const unuse = evolu.useOwner(owner, transports);
      return () => (diag("evolu.unuseOwner", { owner: owner.id }), unuse());
    },
    deleteOwner: (owner) => {
      const t0 = performance.now();
      return evolu.deleteOwner(owner).then((r) => {
        diag("evolu.deleteOwner", {
          owner: owner.id,
          ms: msSince(t0),
          ok: r.ok,
        });
        return r;
      });
    },
  };
  const byName = new Map<PropertyKey, unknown>(Object.entries(overrides));
  return new Proxy(evolu, {
    get: (t, p, r): unknown =>
      byName.has(p) ? byName.get(p) : Reflect.get(t, p, r),
  });
};
const lastRowsRead = new Map<
  string,
  Lsync.StoreTrace & { readonly at: number }
>();
const lastDbRead = new Map<
  string,
  Evolu.EvoluDbTrace & { readonly at: number }
>();
export const diagLinksyncEvent = (e: Evolu.LinkyEvoluEvent): void => {
  if (!enabled) return;
  if (e._tag === "Trace") {
    const at = performance.now();
    if (e.trace._tag === "RowsRead")
      lastRowsRead.set(e.trace.table, { ...e.trace, at });
    if (e.trace._tag === "Read")
      lastDbRead.set(e.trace.table, { ...e.trace, at });
    const { _tag, ...fields } = e.trace;
    return diag(`trace.${_tag}`, fields);
  }
  const { _tag, ...fields } = e;
  diag(`linksync.${_tag}`, { data: toDiagnosticValue(fields) });
};
const relaysOf = (d: {
  readonly acceptedBy: ReadonlyArray<string>;
  readonly rejectedBy: ReadonlyArray<{ readonly relay: string }>;
}) => ({ accepted: d.acceptedBy, rejected: d.rejectedBy.map((r) => r.relay) });
export const diagLinkstrEvent = (e: InspectorEvent): void => {
  if (!enabled) return;
  const f = (k: string) =>
    toDiagnosticValue(readField("event" in e ? e.event : null, k));
  switch (e._tag) {
    case "OperationSucceeded":
      return diag("nostr.operation", {
        name: e.name,
        rumor: e.rumorId,
        client: e.clientId,
        recipientCopy: relaysOf(e.recipientCopy),
        selfCopy: e.selfCopy === null ? null : relaysOf(e.selfCopy),
      });
    case "OperationFailed":
      return diag("nostr.operationFailed", {
        name: e.name,
        error: toDiagnosticValue(e.error),
      });
    case "WirePublished": {
      const results = e.results.map(({ relay, accepted, detail }) => ({
        relay,
        accepted,
        detail,
      }));
      return diag("nostr.published", { wrap: e.wrapId, results });
    }
    case "WireFetched":
      return diag("nostr.fetched", {
        relay: e.relay,
        events: e.events.length,
        detail: e.detail,
      });
    case "WireEventReceived":
      return diag("nostr.received", {
        relay: e.relay,
        id: f("id"),
        kind: f("kind"),
      });
    case "InboxRouted":
      return diag("nostr.inboxRouted", {
        wrap: e.wrapId,
        rumorKind: e.rumorKind,
        delivery: e.delivery,
        fact: f("_tag"),
      });
    case "InboxEventUnconfirmed":
      return diag("nostr.inboxUnconfirmed", {
        wrap: e.wrapId,
        delivery: e.delivery,
        fact: e.eventTag,
        error: e.error,
      });
    case "InboxWrapDeduped":
      return diag("nostr.inboxDeduped", { wrap: e.wrapId });
    case "InboxWalkGivenUp":
    case "WireSubscribed":
    case "WireSubscriptionEnded":
    case "WireRequestResent":
      return diag(`nostr.${e._tag}`, { relay: e.relay });
    case "WirePlainPublished":
    case "PlainOperationSucceeded":
    case "ProfileWatchRouted":
      return;
  }
};
export const LINKY_SCOPES = Object.keys(Lsync.linkyScopes).filter(
  (s): s is Lsync.LinkyScope => Object.hasOwn(Lsync.linkyScopes, s),
);
export const diagStoreOpened = (store: Lsync.LinkyStore, t0: number): void => {
  if (!enabled) return;
  diag("store.opened", {
    ms: msSince(t0),
    appOwner: store.appOwner.id,
    subscribed: store.subscribedOwners(),
  });
  void run(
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
  t0: number,
  value: unknown,
): void => {
  if (!enabled) return;
  const reads = (liveReads.get(label) ?? 0) + 1;
  liveReads.set(label, reads);
  const ms = msSince(t0);
  const table = LABEL_TABLES[label];
  const st = table === undefined ? undefined : lastRowsRead.get(table);
  const sq = table === undefined ? undefined : lastDbRead.get(table);
  const storeSplit =
    st?._tag === "RowsRead" && st.at >= t0
      ? {
          sqlRows: st.sqlRows,
          merged: st.merged,
          live: st.live,
          tombstones: st.merged - st.live,
          storeMs: st.ms,
          mergeMs: st.mergeMs,
          groupMs: ms - st.ms,
        }
      : {};
  const sqlSplit =
    sq?._tag === "Read" && sq.at >= t0
      ? { sqlMs: sq.queryMs, mapMs: sq.mapMs, uncached: sq.uncached }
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
  enabled
    ? Effect.map(Effect.timed(effect), ([took, res]) => {
        diag(ev, { ...fields, ms: Math.round(Duration.toMillis(took)) });
        return res;
      })
    : effect;
const decodeQuery = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Tuple([
      Schema.String,
      Schema.Array(Schema.Unknown),
      Schema.Array(Schema.Unknown),
    ]),
  ),
);
const isLinkyQuery = (v: string): v is LinkyQuery =>
  Option.isSome(decodeQuery(v));
const planQueryOf = (q: LinkyQuery): LinkyQuery | null =>
  Option.match(decodeQuery(q), {
    onNone: () => null,
    onSome: ([sql, params, opts]) => {
      const plan = JSON.stringify([`EXPLAIN QUERY PLAN ${sql}`, params, opts]);
      return isLinkyQuery(plan) ? plan : null;
    },
  });
export const measureSubscribedQueries = async () => {
  const evolu = diagnosed;
  if (evolu === null) return null;
  const measured = [];
  for (const [q, subscribers] of subscribedQueries) {
    const t0 = performance.now();
    const rows = await evolu.loadQuery(q, { cache: false }).then(
      (l) => l.length,
      () => null,
    );
    const ms = msSince(t0);
    const pq = planQueryOf(q);
    const plan = pq
      ? await evolu.loadQuery(pq, { cache: false }).then(
          (r) => r.map((x) => String(x.detail)),
          () => null,
        )
      : null;
    measured.push({ query: queryLabel(q), subscribers, rows, ms, plan });
  }
  return {
    queries: measured.length,
    subscribers: activeSubs,
    totalMs: measured.reduce((t, { ms }) => t + ms, 0),
    measured: [...measured].sort((a, b) => b.ms - a.ms),
  };
};
const GATES: Readonly<
  Record<string, readonly [(e: DiagnosticsEntry) => boolean, string]>
> = {
  "ui.hydrationGate": [
    (e) => e.hydrated === false,
    "a restored account waits for its first hydration (phones)",
  ],
  "ui.laneMigrationGate": [
    (e) => e.migrating === true,
    "the device's first lane-to-shard migration run, up to 15 s",
  ],
  "ui.evoluWaitBanner": [
    (e) => e.shown === true,
    "not hydrated 3 s after the device was online",
  ],
  "ui.chat": [
    (e) => e.state === "Loading",
    "contacts or messages not read yet",
  ],
  "boot.status": [
    (e) => e.status !== "Booting" && e.status !== "Booted",
    "boot waits on storage, a data move or another tab",
  ],
};
export const gatesShown = (log: ReadonlyArray<DiagnosticsEntry>) => {
  const shown: {
    gate: string;
    shownAt: number;
    hiddenAt: number | null;
    reason: string;
    state: unknown;
  }[] = [];
  const open = new Map<string, (typeof shown)[number]>();
  for (const e of log) {
    const g = GATES[e.ev];
    if (!g) continue;
    const cur = open.get(e.ev);
    if (g[0](e)) {
      if (cur) continue;
      const rec = {
        gate: e.ev,
        shownAt: e.t,
        hiddenAt: null,
        reason: g[1],
        state: e.status ?? e.state ?? null,
      };
      open.set(e.ev, rec);
      shown.push(rec);
    } else if (cur) {
      cur.hiddenAt = e.t;
      open.delete(e.ev);
    }
  }
  return shown;
};
export const bootQueueSummary = (log: ReadonlyArray<DiagnosticsEntry>) =>
  loadsPerSecond.map(({ cached, uncached }, second) => {
    const evs = (m: string) =>
      log.filter(
        (e) =>
          Math.floor(e.t / 1000) === second &&
          e.ev === "evolu.console" &&
          e.message === m,
      );
    const batches = evs("mutateBatch");
    const mutationChanges = batches.reduce((tot, e) => {
      const n = Array.isArray(e.data)
        ? readField(e.data[0], "changeCount")
        : undefined;
      return tot + (typeof n === "number" ? n : 0);
    }, 0);
    return {
      second,
      syncApplied: evs("requestApplySyncMessage").length,
      syncCreated: evs("requestCreateSyncMessages").length,
      queryBatches: evs("queryBatch").length,
      queriesCached: cached,
      queriesUncached: uncached,
      mutationBatches: batches.length,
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
  log: ReadonlyArray<DiagnosticsEntry>,
): Readonly<Record<string, SyncTraffic>> => {
  const traffic: Record<string, SyncTraffic> = {};
  for (const e of log) {
    if (e.ev !== "evolu.console") continue;
    const inc = e.message === "transportProtocolMessage";
    if (!inc && e.message !== "sendProtocolMessage") continue;
    const frame: unknown = Array.isArray(e.data) ? e.data[0] : undefined;
    const owner = readField(frame, "ownerId");
    const bytes = readField(frame, "byteLength");
    if (typeof owner !== "string" || typeof bytes !== "number") continue;
    const s = (traffic[owner] ??= {
      inFrames: 0,
      inBytes: 0,
      outFrames: 0,
      outBytes: 0,
    });
    s[inc ? "inFrames" : "outFrames"] += 1;
    s[inc ? "inBytes" : "outBytes"] += bytes;
  }
  return traffic;
};
export type RedactedCell =
  | null
  | number
  | boolean
  | string
  | { readonly s: number }
  | { readonly b: number };
export const SECRET_CELL = "[secret]";
const KEPT_COLUMNS: ReadonlySet<string> = new Set(
  "id ownerId createdAt updatedAt isDeleted table column conversationId contactId messageId operationId transferId listingId keysetId ecashSendId wrapId rumorId clientId replyToId rootMessageId editedFromId payoutTxid pubkey peerPubkey reactorPubkey authorPubkey readerPubkey npub direction status localOnly isEdited kind state side unit rail intervalUnit lastRunStatus role method iconKind category phase source scope key currency closedByHand mint mintUrl sourceMint timeZone".split(
    " ",
  ),
);
const SECRET_COLUMNS: Readonly<Record<string, ReadonlySet<string>>> = {
  nostrIdentity: new Set(["nsec"]),
  cashuProof: new Set(["secret", "c", "dleq"]),
  cashuOperation: new Set(["tokenText", "quoteId"]),
  cashuToken: new Set(["token", "originalTokenText", "rawToken"]),
};
const SECRET_NAME =
  /secret|nsec|mnemonic|seed|priv|writekey|encryptionkey|token|proof|quoteid/i;
const isLocalOnlyTable = (t: string) => t.startsWith("_");
export const isSecretColumn = (t: string, c: string): boolean =>
  c !== "id" &&
  (isLocalOnlyTable(t) ||
    SECRET_COLUMNS[t]?.has(c) === true ||
    SECRET_NAME.test(c));
export const redactCell = (
  table: string,
  col: string,
  v: unknown,
): RedactedCell => {
  if (isSecretColumn(table, col)) return SECRET_CELL;
  if (v === null || v === undefined) return null;
  if (typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v === "bigint") return Number(v);
  if (v instanceof Uint8Array) return { b: v.byteLength };
  if (typeof v === "string") return KEPT_COLUMNS.has(col) ? v : { s: v.length };
  return { s: String(v).length };
};
const ownerOf = (v: unknown): string | null =>
  Commo.OwnerIdBytes.is(v)
    ? Commo.ownerIdBytesToOwnerId(v)
    : typeof v === "string"
      ? v
      : null;
const tsOf = (v: unknown): string | null => {
  if (!Local.TimestampBytes.is(v)) return null;
  const { millis, counter } = Local.timestampBytesToTimestamp(v);
  return `${new Date(millis).toISOString()}#${counter}`;
};
const num = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0));
const HIST_COLS = [
  "owner",
  "table",
  "id",
  "column",
  "timestamp",
  "value",
  "reason",
  "origin",
  "quarantinedAt",
] as const;
export type RedactedHistoryRow = Readonly<
  Record<(typeof HIST_COLS)[number], RedactedCell>
>;
export const redactHistoryRow = (row: Commo.Row): RedactedHistoryRow => {
  const table = typeof row.table === "string" ? row.table : "";
  const column = typeof row.column === "string" ? row.column : "";
  const q = (f: string) => redactCell("evolu_message_quarantine", f, row[f]);
  return {
    owner: ownerOf(row.ownerId),
    table,
    id: Commo.IdBytes.is(row.id)
      ? Commo.idBytesToId(row.id)
      : redactCell("", "id", row.id),
    column,
    timestamp: tsOf(row.timestamp),
    value: redactCell(table, column, row.value),
    reason: q("reason"),
    origin: q("origin"),
    quarantinedAt: q("quarantinedAt"),
  };
};
const createQuery = Commo.createQueryBuilder(Evolu.LinkyEvoluSchema);
const PAGE = 2_000;
const OutboxJobs = Schema.fromJsonString(Schema.Array(Schema.Unknown));
const ownerLabels = async (
  store: Lsync.LinkyStore,
): Promise<ReadonlyMap<string, string>> => {
  const map = new Map<string, string>([[store.appOwner.id, "app"]]);
  for (const scope of LINKY_SCOPES) {
    if (Lsync.linkyScopes[scope].owner !== "shard") continue;
    const active = await run(store.activeIndex(scope));
    const max =
      Lsync.linkyScopes[scope].rotation === null ? active : active + 1;
    for (let i = 0; i <= max; i += 1)
      map.set(store.shardOwner(scope, i).id, `${scope}#${i}`);
  }
  return map;
};
const syncStateOf = (
  state: Local.SyncState | null,
  name: string,
  labelOf: (o: string) => string,
) => {
  if (state === null) return null;
  const relayOf = new Map(state.transports.map((t) => [t.id, t.label]));
  const tenant = state.tenants.find((t) => t.name === name);
  return {
    transports: state.transports.map(({ label, connection }) => ({
      relay: label,
      connection: connection.type,
      openedAt: connection.type === "Connecting" ? null : connection.openedAt,
      error: connErr(connection),
    })),
    tenant:
      tenant === undefined
        ? null
        : tenant.type === "Refused"
          ? { refused: tenant.error.type }
          : tenant.owners.map((owner) => ({
              owner: owner.ownerId,
              label: labelOf(owner.ownerId),
              type: owner.type,
              routes:
                owner.type === "Writable"
                  ? owner.routes.map((r) => ({
                      relay: relayOf.get(r.transportId) ?? r.transportId,
                      type: r.type,
                      completeAt: r.completeAt,
                      lastSentAt: r.lastSentAt,
                      lastReceivedAt: r.lastReceivedAt,
                      ...routeErrs(r),
                    }))
                  : [],
            })),
  };
};
const deviceStateOf = (
  kv: KeyValuePort,
  appOwner: Lsync.LinkyStore["appOwner"]["id"],
) => {
  const outbox = kv.getItem(OUTBOX_STORAGE_KEY);
  const retainedFrom = Object.fromEntries(
    LINKY_SCOPES.flatMap((scope) => {
      const p = Lsync.linkyScopes[scope];
      if (p.owner !== "shard" || p.forget === "never") return [];
      const s = kv.getItem(`linky.shards.retainedFrom.${appOwner}.${scope}`);
      return [[scope, s === null ? null : Number(s)]];
    }),
  );
  const jobs =
    outbox === null
      ? 0
      : Option.match(Schema.decodeUnknownOption(OutboxJobs)(outbox), {
          onNone: () => null,
          onSome: (j) => j.length,
        });
  return {
    retainedFrom,
    awaitingFirstHydration: Evolu.isAwaitingFirstHydration(kv, appOwner),
    laneMigration: {
      doneLocally: LMig.isLaneMigrationDoneLocally(kv),
      gracePeriodActive: LMig.isLaneGracePeriodActive(Date.now()),
      ingestedKey: LMig.readIngestedLanesKey(kv),
      checkedAtMs: LMig.readLanesCheckedAtMs(kv),
    },
    outbox: { bytes: outbox?.length ?? 0, jobs },
  };
};
export const dumpEvoluDatabase = async ({
  evolu,
  store,
  syncState,
  relayUrls,
  kv,
}: {
  readonly kv: KeyValuePort;
  readonly evolu: Evolu.LinkyEvolu;
  readonly store: Lsync.LinkyStore;
  readonly syncState: Local.SyncState | null;
  readonly relayUrls: ReadonlyArray<string>;
}) => {
  const sql = Commo.kyselySql;
  const select = (sub: ReturnType<typeof sql<Commo.Row>>) =>
    evolu.loadQuery(
      createQuery((db) => db.selectFrom(sub.as("dump")).selectAll()),
      { cache: false },
    );
  const ownerMap = await ownerLabels(store);
  const labelOf = (o: string) => ownerMap.get(o) ?? "unlabeled";
  const withLabel = (r: Commo.Row) => {
    const owner = ownerOf(r.owner);
    return { ...r, owner, label: owner === null ? null : labelOf(owner) };
  };
  const withRange = (r: Commo.Row) => ({
    ...withLabel(r),
    oldest: tsOf(r.oldest),
    newest: tsOf(r.newest),
  });
  const schema = await select(
    sql<Commo.Row>`(select "type", "name", "tbl_name" as "tableName", "sql" from sqlite_master order by "type", "name")`,
  );
  const [pages] = await select(
    sql<Commo.Row>`(select (select page_count from pragma_page_count()) as "pageCount", (select page_size from pragma_page_size()) as "pageSize", (select freelist_count from pragma_freelist_count()) as "freelistCount")`,
  );
  const dbstat = await select(
    sql<Commo.Row>`(select "name", count(*) as "pages", sum("pgsize") as "bytes" from dbstat group by "name" order by "bytes" desc)`,
  ).catch(() => null);
  const tableNames = schema.flatMap((r) =>
    r.type === "table" && typeof r.name === "string" ? [r.name] : [],
  );
  const tables = [];
  const rows: Record<
    string,
    {
      readonly columns: ReadonlyArray<string>;
      readonly rows: ReadonlyArray<ReadonlyArray<RedactedCell>>;
    }
  > = {};
  for (const table of tableNames) {
    const info = await select(
      sql<Commo.Row>`(select "name" from pragma_table_info(${table}))`,
    );
    const columns = info.flatMap((r) =>
      typeof r.name === "string" ? [r.name] : [],
    );
    const valB = sql.join(
      columns.map((c) => sql`coalesce(length(${sql.ref(c)}), 0)`),
      sql` + `,
    );
    const isApp = columns.includes("ownerId") && !table.startsWith("evolu_");
    const tbl = sql.table(table);
    const [totals] = await select(
      sql<Commo.Row>`(select count(*) as "rows", sum(${valB}) as "valueBytes" from ${tbl})`,
    );
    const perOwner = isApp
      ? (
          await select(
            sql<Commo.Row>`(select "ownerId" as "owner", count(*) as "rows", sum("isDeleted" = 1) as "deleted", sum(${valB}) as "valueBytes", min("createdAt") as "oldestCreatedAt", max("updatedAt") as "newestUpdatedAt" from ${tbl} group by "ownerId")`,
          )
        ).map(withLabel)
      : null;
    tables.push({
      name: table,
      kind: isLocalOnlyTable(table) ? "localOnly" : isApp ? "app" : "evolu",
      columns,
      rows: num(totals?.rows),
      valueBytes: num(totals?.valueBytes),
      perOwner,
    });
    if (isApp) {
      const listed: Array<ReadonlyArray<RedactedCell>> = [];
      for (let off = 0; ; off += PAGE) {
        const page = await select(
          sql<Commo.Row>`(select * from ${tbl} order by "ownerId", "id" limit ${PAGE} offset ${off})`,
        );
        for (const r of page)
          listed.push(columns.map((c) => redactCell(table, c, r[c])));
        if (page.length < PAGE) break;
      }
      rows[table] = { columns, rows: listed };
    }
  }
  const listHistory = async (
    table: "evolu_history" | "evolu_message_quarantine",
  ) => {
    const listed: Array<ReadonlyArray<RedactedCell>> = [];
    for (let after = 0; ; ) {
      const page = await select(
        sql<Commo.Row>`(select rowid as "rid", * from ${sql.table(table)} where rowid > ${after} order by rowid limit ${PAGE})`,
      );
      for (const r of page) {
        const red = redactHistoryRow(r);
        listed.push(HIST_COLS.map((c) => red[c]));
      }
      const last = page.at(-1);
      if (page.length < PAGE || last === undefined) break;
      after = num(last.rid);
    }
    return { columns: HIST_COLS, rows: listed };
  };
  const histSum = async (byTable: boolean) => {
    const col = byTable ? sql`, "table"` : sql``;
    const res = await select(
      sql<Commo.Row>`(select "ownerId" as "owner"${col}, count(*) as "rows", count(distinct "timestamp") as "mutations", sum(length("value")) as "valueBytes", min("timestamp") as "oldest", max("timestamp") as "newest" from evolu_history group by "ownerId"${col})`,
    );
    return res.map(withRange);
  };
  const [
    historyPerOwnerTable,
    historyPerOwner,
    tsRows,
    usageRows,
    [ver],
    [cfg],
  ] = await Promise.all([
    histSum(true),
    histSum(false),
    select(
      sql<Commo.Row>`(select "ownerId" as "owner", count(*) as "rows", min("t") as "oldest", max("t") as "newest" from evolu_timestamp group by "ownerId")`,
    ),
    select(
      sql<Commo.Row>`(select "ownerId" as "owner", "storedBytes", "firstTimestamp", "lastTimestamp" from evolu_usage)`,
    ),
    select(sql<Commo.Row>`(select "dbVersion" from evolu_version)`),
    select(sql<Commo.Row>`(select "clock" from evolu_config)`),
  ]);
  const shards = await Promise.all(
    LINKY_SCOPES.map(async (scope) => ({
      scope,
      activeIndex: await run(store.activeIndex(scope)),
      visible: (await run(store.visibleShards(scope))).map(
        ({ index, owner }) => ({ index, owner: owner.id }),
      ),
    })),
  );
  const pageCount = num(pages?.pageCount);
  const pageSize = num(pages?.pageSize);
  return {
    database: {
      name: evolu.name,
      dbVersion: ver?.dbVersion ?? null,
      clock: tsOf(cfg?.clock),
      pageCount,
      pageSize,
      freelistCount: num(pages?.freelistCount),
      fileBytes: pageCount * pageSize,
      dbstat,
    },
    schema,
    config: {
      appOwner: store.appOwner.id,
      relays: relayUrls,
      hydrated: await run(store.hydrated),
      subscribedOwners: store
        .subscribedOwners()
        .map((owner) => ({ owner, label: labelOf(owner) })),
      shards,
    },
    owners: Object.fromEntries(ownerMap),
    deviceState: deviceStateOf(kv, store.appOwner.id),
    syncState: syncStateOf(syncState, evolu.name, labelOf),
    tables,
    history: { perOwner: historyPerOwner, perOwnerTable: historyPerOwnerTable },
    timestamps: { perOwner: tsRows.map(withRange) },
    usage: usageRows.map((r) => ({
      ...withLabel(r),
      storedBytes: num(r.storedBytes),
      firstTimestamp: tsOf(r.firstTimestamp),
      lastTimestamp: tsOf(r.lastTimestamp),
    })),
    rows: {
      ...rows,
      evolu_history: await listHistory("evolu_history"),
      evolu_message_quarantine: await listHistory("evolu_message_quarantine"),
    },
  };
};
