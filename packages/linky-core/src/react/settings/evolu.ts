import * as Evolu from "@evolu/common";
import type { SyncState } from "@evolu/common/local-first";
import { messageScopes, type LinkyStore } from "@linky-fit/linksync";
import * as le from "@linky-fit/linksync/evolu";
import * as LR from "@linky-fit/linkstr-react";
import { base64 } from "@scure/base";
import { Effect } from "effect";
import { useEffect, useMemo } from "react";
import { reportAppLog } from "../../inspector/appLog";
import { getInspectorEmissionEnabled as inspOn } from "../../inspector/inspector";
import * as se from "../../state/session/evolu";
import { reportShardsSubscribed } from "../../state/session/evoluInspector";
import * as es from "../../state/session/evoluSettings";
import type { JsonValue } from "../../types/json";
import { decodeBase64Url } from "../../utils/base64";
import { isRecord } from "../../utils/unknown";
import { emitInspector, useSerialPasses } from "../helpers";

type Row = Record<string, unknown>;
type Cnt = { count: number };
type StMap = Readonly<Record<string, es.EvoluServerStatus>>;
type StEnt = readonly [string, es.EvoluServerStatus];
const mkQ = Evolu.createQueryBuilder(le.LinkyEvoluSchema);
const TABLES = Object.keys(le.LinkyEvoluSchema);
const sql = Evolu.kyselySql;
const CH = "evolu.sync" as const;
const lo = (s: string) => s.toLowerCase();
const appLog = (tag: string, summary: string, payload: unknown) =>
  reportAppLog({ tag, summary, payload });
const toJson = (v: unknown): JsonValue => {
  if (v == null) return null;
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean")
    return v;
  if (Array.isArray(v)) return v.map(toJson);
  if (!isRecord(v)) return String(v);
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toJson(x)]));
};
const toRows = (rs: readonly Row[]): Record<string, JsonValue>[] =>
  rs.map((r) =>
    Object.fromEntries(Object.entries(r).map(([k, v]) => [k, toJson(v)])),
  );
const readCnt = (rs: readonly Row[]) => {
  const c = rs[0]?.count;
  return typeof c === "number" && Number.isFinite(c) && c >= 0 ? c : null;
};
const toBytes = (v: unknown): number[] => {
  if (v instanceof Uint8Array) return [...v];
  const xs = Array.isArray(v) ? v : isRecord(v) ? Object.values(v) : [];
  return xs.every((x): x is number => typeof x === "number") ? xs : [];
};
const toB64 = (v: unknown) => base64.encode(Uint8Array.from(toBytes(v)));
// Evolu HLC timestamp: first 6 of 16 bytes are big-endian 48-bit epoch ms.
const tsDate = (v: unknown) => {
  const a = toBytes(v);
  const ms = a.length < 8 ? 0 : a.slice(0, 6).reduce((n, b) => n * 256 + b, 0);
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const d = new Date(ms);
  return isNaN(d.getTime()) ? "Invalid timestamp" : d.toLocaleString("cs-CZ");
};
export const rawQuery = <R extends Evolu.Row>(
  sub: ReturnType<typeof Evolu.kyselySql<R>>,
  alias: string,
) => mkQ((db) => db.selectFrom(sub.as(alias)).selectAll());
const histCntQ = rawQuery(
  sql<Cnt>`(select count(*) as count from "evolu_history")`,
  "history",
);
const probeWs = (url: string, sig: AbortSignal) =>
  new Promise<boolean>((res) => {
    if (sig.aborted) return res(false);
    let ws: WebSocket | null = null;
    const fin = (ok: boolean) => {
      clearTimeout(t);
      sig.removeEventListener("abort", fail);
      try {
        ws?.close();
      } catch {
        // ignore
      }
      res(ok);
    };
    const fail = () => fin(false);
    sig.addEventListener("abort", fail, { once: true });
    const t = setTimeout(fail, 3500);
    try {
      ws = new WebSocket(url);
      ws.onopen = () => fin(true);
      ws.onerror = ws.onclose = fail;
    } catch {
      fail();
    }
  });
export const useOpenedEvolu = (): se.OpenedEvolu => {
  const o = LR.useAtomValue(se.evoluAtom);
  if (o === null) throw new Error("No Evolu database while signed out");
  return o;
};
export const useLinkyEvolu = () => useOpenedEvolu().evolu;
export const forgetChatShards = async (store: LinkyStore) => {
  const fx = Effect.forEach(messageScopes, (sc) =>
    Effect.map(store.forget(sc), (sh) =>
      sh.map((s) => ({ ...s, owner: store.shardOwner(sc, s.index).id })),
    ),
  );
  let out;
  try {
    out = (await Effect.runPromise(fx)).flat();
  } catch (e: unknown) {
    const error = e instanceof Error ? e.message : String(e);
    if (inspOn())
      appLog(
        "evolu.shardsForgetFailed",
        "Could not forget old chat shards locally",
        { error },
      );
    throw e;
  }
  if (inspOn()) {
    const summary = `Forgot ${out.length} old chat shards locally`;
    const links = { owner: out.map((s) => s.owner) };
    emitInspector({
      channel: CH,
      tag: "ShardsForgotten",
      summary,
      links,
      payload: out,
    });
    reportShardsSubscribed(
      "forget",
      (await Effect.runPromise(store.syncOwners())).map((o) => o.id),
    );
  }
  return out;
};
export const retryQuotaSync = (ev: le.LinkyEvolu, st: SyncState | null) => {
  const ids = [
    ...new Set(le.syncStateQuotaErrors(st, ev.name).map((e) => e.ownerId)),
  ];
  ids.forEach((id) => ev.requestSync(id));
  return ids;
};
export const useEvoluLastError = (opts?: { logToConsole?: boolean }) => {
  const log = opts?.logToConsole ?? false;
  const { evolu: ev, run } = useOpenedEvolu();
  const [lastErr, setLastErr] = LR.useAtom(es.evoluLastErrorAtom);
  useEffect(() => {
    const { evoluError, syncState } = run.deps;
    let last: es.EvoluError | null = null;
    const upd = () => {
      const err =
        evoluError.get() ??
        le.syncStateQuotaErrors(syncState.get(), ev.name)[0]?.error ??
        null;
      if (err === last) return;
      last = err;
      setLastErr(err);
      if (!err) return;
      if (log) console.log("[linky][evolu] error", err.type);
      const links = "ownerId" in err ? { owner: err.ownerId } : {};
      emitInspector({
        channel: CH,
        tag: "EvoluError",
        summary: `Evolu reported ${err.type}`,
        links,
        payload: { type: err.type },
      });
    };
    upd();
    const u = [evoluError.subscribe(upd), syncState.subscribe(upd)];
    return () => u.forEach((f) => f());
  }, [ev, log, run, setLastErr]);
  return lastErr;
};
export interface EvoluHistoryRow {
  table: string;
  column: string;
  id: string;
  value: JsonValue;
  timestamp: string;
  [key: string]: JsonValue;
}
export const loadEvoluHistoryData = (
  ev: le.LinkyEvolu,
  limit = 100,
  offset = 0,
): Promise<EvoluHistoryRow[]> => {
  const s = sql<Evolu.Row>`(select * from "evolu_history" order by "timestamp" desc limit ${limit} offset ${offset})`;
  const mapR = (r: Record<string, JsonValue>): EvoluHistoryRow => ({
    ...r,
    table: String(r.table ?? ""),
    column: String(r.column ?? ""),
    ownerId: toB64(r.ownerId),
    id: toB64(r.id),
    value: r.value,
    timestamp: tsDate(r.timestamp),
  });
  return ev.loadQuery(rawQuery(s, "history")).then(
    (rs) => toRows(rs).map(mapR),
    (e) => {
      console.error("Failed to load evolu_history:", e);
      return [];
    },
  );
};
export const loadEvoluCurrentData = async (ev: le.LinkyEvolu) => {
  const out: Record<string, Record<string, JsonValue>[]> = {};
  for (const t of TABLES) {
    const s = sql<Evolu.Row>`(select * from ${sql.table(t)} limit ${100})`;
    out[t] = await ev.loadQuery(rawQuery(s, "rows")).then(toRows, () => []);
  }
  return out;
};
export const useEvoluDatabaseInfoState = (opts?: { enabled?: boolean }) => {
  const on = opts?.enabled ?? true;
  const ev = useLinkyEvolu();
  const setInfo = LR.useAtomSet(es.evoluDatabaseInfoAtom);
  const refresh = useSerialPasses(on ? ev : null, async (e, stop) => {
    const histP = e.loadQuery(histCntQ).then(readCnt, () => null);
    const tableCounts: Record<string, number | null> = {};
    for (const t of TABLES) {
      if (stop()) break;
      const s = sql<Cnt>`(select count(*) as count from ${sql.table(t)})`;
      tableCounts[t] = await e
        .loadQuery(rawQuery(s, "c"))
        .then(readCnt, () => null);
    }
    const historyCount = await histP;
    if (!stop())
      setInfo({ bytes: 0, tableCounts, historyCount, updatedAtMs: Date.now() });
    return null;
  });
  useEffect(
    () => (on ? ev.subscribeQuery(histCntQ)(refresh) : undefined),
    [ev, on, refresh],
  );
};
export const useEvoluServers = () => {
  const cfg = LR.useAtomValue(se.evoluRelaySettingsAtom);
  const [sv, setSv] = LR.useAtom(es.evoluServersAtom);
  const ready = LR.useAtomValue(es.evoluServerProbesReadyAtom);
  const activeUrls = useMemo(() => {
    const off = new Set(sv.disabledUrls.map(lo));
    return sv.configuredUrls.filter((u) => !off.has(lo(u)));
  }, [sv.configuredUrls, sv.disabledUrls]);
  const sync = (fn: () => void) => {
    fn();
    setSv((c) => ({
      ...c,
      configuredUrls: [...cfg.configuredUrls()],
      disabledUrls: [...cfg.disabledUrls()],
      reloadRequired: true,
    }));
  };
  const off = activeUrls.map((u) => [u, "disconnected" as const]);
  return {
    configuredUrls: sv.configuredUrls,
    activeUrls,
    statusByUrl: ready
      ? sv.statusByUrl
      : { ...sv.statusByUrl, ...Object.fromEntries(off) },
    reloadRequired: sv.reloadRequired,
    isOffline: (u: string) => sv.disabledUrls.some((d) => lo(d) === lo(u)),
    isRecommended: cfg.isRecommended,
    setServerOffline: (u: string, b: boolean) =>
      sync(() => cfg.setDisabled(u, b)),
    setServerUrls: (next: string[]) =>
      sync(() => {
        cfg.setUrls(next);
        const p = {
          configuredUrls: cfg.configuredUrls(),
          activeUrls: cfg.activeUrls(),
        };
        if (inspOn())
          appLog(
            "evolu.serversChanged",
            "Updated Evolu servers; reload required",
            p,
          );
      }),
  } as const;
};
export const useEvoluServerProbes = (opts: {
  enabled?: boolean;
  canRunNetworkWork: boolean;
}) => {
  const { enabled = true, canRunNetworkWork: net } = opts;
  const { activeUrls } = useEvoluServers();
  const setSv = LR.useAtomSet(es.evoluServersAtom);
  const setReady = LR.useAtomSet(es.evoluServerProbesReadyAtom);
  useEffect(() => setReady(net), [net, setReady]);
  useEffect(() => {
    if (!enabled || !activeUrls.length || !net) return;
    const ac = new AbortController();
    const apply = (fn: (st: StMap) => readonly StEnt[]) =>
      setSv((c) => {
        const d = fn(c.statusByUrl).filter(([u, s]) => c.statusByUrl[u] !== s);
        return d.length
          ? {
              ...c,
              statusByUrl: { ...c.statusByUrl, ...Object.fromEntries(d) },
            }
          : c;
      });
    let first = true;
    const run = async () => {
      const all = first;
      first = false;
      apply((st) =>
        activeUrls
          .filter((u) => all || st[u] === undefined)
          .map((u) => [u, "checking"]),
      );
      const probe = async (u: string): Promise<StEnt> => [
        u,
        (await probeWs(u, ac.signal)) ? "connected" : "disconnected",
      ];
      const res = await Promise.all(activeUrls.map(probe));
      if (!ac.signal.aborted) apply(() => res);
    };
    void run();
    const id = setInterval(run, 15000);
    return () => {
      ac.abort();
      clearInterval(id);
    };
  }, [activeUrls, enabled, net, setSv]);
};
const normId = (v: string) => {
  const b = decodeBase64Url(v);
  return b?.length ? base64.encode(b) : v.trim();
};
export const historyRowsOfOwners = (
  rows: readonly EvoluHistoryRow[],
  ids: readonly string[],
) => {
  const ok = new Set(
    ids.flatMap((x) => (x.trim() ? [x.trim(), normId(x)] : [])),
  );
  return ok.size
    ? rows.filter(
        (r) => typeof r.ownerId === "string" && ok.has(normId(r.ownerId)),
      )
    : [];
};
