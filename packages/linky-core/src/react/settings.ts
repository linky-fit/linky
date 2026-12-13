import * as Evolu from "@evolu/common";
import type { SyncState } from "@evolu/common/local-first";
import * as LA from "@linky-fit/linkauth/signer";
import * as linkshu from "@linky-fit/linkshu";
import * as LS from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import * as ls from "@linky-fit/linksync";
import * as le from "@linky-fit/linksync/evolu";
import type { LinkyEvolu } from "@linky-fit/linksync/evolu";
import { base64 } from "@scure/base";
import {
  Cause,
  Effect,
  Exit,
  type Layer,
  ManagedRuntime,
  Option,
  Schema,
  Struct,
} from "effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { diag, msSince, nameQuery } from "../diagnostics";
import type { I18nKey, Translate } from "../i18n/index";
import { getInspectorEmissionEnabled as inspOn } from "../inspector";
import * as mh from "../lib/chat";
import { normalizeLegacyLocalMessage as norm } from "../lib/chat";
import { isBlockedPubkey, toContactTextFields as toCF } from "../lib/contacts";
import * as lm from "../lib/migrations";
import { archivesToCopy, rawQuery } from "../lib/migrations";
import * as SL from "../lib/misc";
import { type LnurlAuthPreview, runWrite, submitLnurlAuth } from "../lib/misc";
import * as cs from "../lib/wallet";
import { createCashuTokenId, legacyProofsToMarkSpent } from "../lib/wallet";
import type { KeyValuePort } from "../platform";
import {
  type CashuTransferLifecycle as CTL,
  linkshuSeedAtom,
} from "../state/linkshu";
import * as rm from "../state/messages";
import type { ChatWrites } from "../state/messages";
import * as es from "../state/session";
import {
  logApp as log,
  platformAtom,
  reportShardsSubscribed,
} from "../state/session";
import * as Sh from "../state/shell";
import * as C from "../utils";
import * as M from "./misc";
type Row = Record<string, unknown>;
type Cnt = { count: number };
type StMap = Readonly<Record<string, es.EvoluServerStatus>>;
type StEnt = readonly [string, es.EvoluServerStatus];
export { rawQuery };
const TABLES = Object.keys(le.LinkyEvoluSchema);
const sql = Evolu.kyselySql;
const CH = "evolu.sync" as const;
const lo = (s: string) => s.toLowerCase();
const toJson = (v: unknown): C.JsonValue => {
  if (v == null) return null;
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean")
    return v;
  if (Array.isArray(v)) return v.map(toJson);
  if (!C.isRecord(v)) return String(v);
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toJson(x)]));
};
const toRows = (rs: readonly Row[]): Record<string, C.JsonValue>[] =>
  rs.map((r) =>
    Object.fromEntries(Object.entries(r).map(([k, v]) => [k, toJson(v)])),
  );
const readCnt = (rs: readonly Row[]) => {
  const c = rs[0]?.count;
  return typeof c === "number" && Number.isFinite(c) && c >= 0 ? c : null;
};
const toBytes = (v: unknown): number[] => {
  if (v instanceof Uint8Array) return [...v];
  const xs = Array.isArray(v) ? v : C.isRecord(v) ? Object.values(v) : [];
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
export const useOpenedEvolu = (): es.OpenedEvolu => {
  const o = LR.useAtomValue(es.evoluAtom);
  if (o === null) throw new Error("No Evolu database while signed out");
  return o;
};
export const useLinkyEvolu = () => useOpenedEvolu().evolu;
export const forgetChatShards = async (store: ls.LinkyStore) => {
  const fx = Effect.forEach(ls.messageScopes, (sc) =>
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
      log(
        "evolu.shardsForgetFailed",
        "Could not forget old chat shards locally",
        { error },
      );
    throw e;
  }
  if (inspOn()) {
    const sum = `Forgot ${out.length} old chat shards locally`;
    const links = { owner: out.map((s) => s.owner) };
    M.emitInspector({
      channel: CH,
      tag: "ShardsForgotten",
      summary: sum,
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
      M.emitInspector({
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
  value: C.JsonValue;
  timestamp: string;
  [key: string]: C.JsonValue;
}
export const loadEvoluHistoryData = (
  ev: le.LinkyEvolu,
  limit = 100,
  offset = 0,
): Promise<EvoluHistoryRow[]> => {
  const s = sql<Evolu.Row>`(select * from "evolu_history" order by "timestamp" desc limit ${limit} offset ${offset})`;
  const mapR = (r: Record<string, C.JsonValue>): EvoluHistoryRow => ({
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
  const out: Record<string, Record<string, C.JsonValue>[]> = {};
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
  const refresh = M.useSerialPasses(on ? ev : null, async (e, stop) => {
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
      setInfo({
        bytes: 0,
        tableCounts,
        historyCount,
        updatedAtMs: Date.now(),
      });
    return null;
  });
  useEffect(
    () => (on ? ev.subscribeQuery(histCntQ)(refresh) : undefined),
    [ev, on, refresh],
  );
};
const useEvoluServers = () => {
  const cfg = LR.useAtomValue(es.evoluRelaySettingsAtom);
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
          log(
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
  const b = C.decodeBase64Url(v);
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
type ImpC = C.ContactRowLike & { id: ls.ContactId };
type Picked = { readonly text: () => Promise<string> };
type CF = "name" | "npub" | "lnAddress" | "groupName" | "groupNamesJson";
const decP = Schema.decodeUnknownOption(Schema.Array(linkshu.ImportProofDraft));
const decO = Schema.decodeUnknownOption(linkshu.NewOperation);
const decL = Schema.decodeUnknownOption(linkshu.LegacyTokenRow);
const decJ = Schema.decodeUnknownOption(Schema.fromJsonString(C.JsonValue));
const tr = (v: unknown) => (typeof v === "string" ? v.trim() : "") || null;
const clean = (v: unknown, m = 1000) =>
  String(v ?? "")
    .trim()
    .slice(0, m) || null;
const arr = (v: unknown) => (Array.isArray(v) ? v : []);
const aKey = (n?: string | null, ln?: string | null) =>
  `${(n ?? "").trim()}\n${(ln ?? "").trim().toLowerCase()}`;
const mapC = (
  c: Partial<Record<CF, unknown>>,
  fn: (v: unknown) => string | null,
) => ({
  name: fn(c.name),
  npub: fn(c.npub),
  lnAddress: fn(c.lnAddress),
  groupName: fn(c.groupName),
  groupNamesJson: fn(c.groupNamesJson),
});
export interface FileExport {
  blob: Blob;
  fileName: string;
  title: string;
}
interface Params<T extends ImpC> {
  cashuOperations: readonly linkshu.StoredOperation[];
  loadCashuProofs: () => Promise<readonly linkshu.StoredProof[]>;
  contacts: readonly T[];
  contactsRepository: Pick<ls.ContactsRepository, "insert" | "update">;
  currentNpub: string | null;
  importCashuLegacyRows: CTL["importLegacyRows"] | null;
  importCashuOperation: CTL["importOperation"] | null;
  importCashuProofs: CTL["importProofs"] | null;
  pushToast: (message: string) => void;
  t: Translate;
  saveFile: (file: FileExport) => Promise<void>;
  isCancelledShareError: (error: unknown) => boolean;
}
const runExport = <T extends ImpC>(p: Params<T>) => {
  const sum = {
    contacts: p.contacts.length,
    operations: p.cashuOperations.length,
  };
  const go = async () => {
    const proofs = await p.loadCashuProofs();
    const now = new Date();
    const data = {
      app: "linky",
      version: 2,
      exportedAt: now.toISOString(),
      contacts: p.contacts.map((c) => mapC(c, tr)),
      cashuProofs: proofs.map((pr) => Struct.omit(pr, ["id", "createdAt"])),
      cashuOperations: p.cashuOperations.map((op) => Struct.omit(op, ["id"])),
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "text/plain;charset=utf-8",
    });
    const fileName = `linky-export-${now.toISOString().slice(0, 10)}.txt`;
    await p.saveFile({ blob, fileName, title: p.t("exportData") });
    const pay = { ...sum, proofs: proofs.length, fileName, size: blob.size };
    log("AppDataExported", "App data export handed to the platform", pay);
    p.pushToast(p.t("exportDone"));
  };
  void go().catch((error: unknown) => {
    if (p.isCancelledShareError(error)) return;
    log("AppDataExportFailed", "App data export failed", { ...sum, error });
    p.pushToast(p.t("exportFailed"));
  });
};
const runImport = async <T extends ImpC>(p: Params<T>, file: Picked | null) => {
  if (!file) return;
  const text = await file.text().catch(() => null);
  if (text === null) return p.pushToast(p.t("importFailed"));
  const root = C.asRecord(Option.getOrNull(decJ(text)));
  if (!root) return p.pushToast(p.t("importInvalid"));
  const [cR, pR, oR, tR] = [
    root.contacts,
    root.cashuProofs,
    root.cashuOperations,
    root.cashuTokens,
  ].map(arr);
  const impP = p.importCashuProofs;
  const impO = p.importCashuOperation;
  const impL = p.importCashuLegacyRows;
  const ready = impP !== null && impO !== null && impL !== null;
  if ((pR.length || oR.length || tR.length) && !ready)
    return p.pushToast(p.t("importWalletNotReady"));
  const byNpub = new Map<string, T>();
  const addrKeys = new Set<string>();
  for (const c of p.contacts) {
    const npub = (c.npub ?? "").trim();
    if (npub) byNpub.set(npub, c);
    else addrKeys.add(aKey(c.name, c.lnAddress));
  }
  const seen = new Set<string>();
  const own = (p.currentNpub ?? "").trim();
  const repo = p.contactsRepository;
  const v: Record<string, number> = {
    added: 0,
    updated: 0,
    proofs: 0,
    operations: 0,
  };
  for (const item of cR) {
    const rec = C.asRecord(item);
    if (!rec) continue;
    const f = mapC(rec, clean);
    if ((!f.name && !f.npub && !f.lnAddress) || (f.npub && f.npub === own))
      continue;
    const ex = f.npub ? byNpub.get(f.npub) : undefined;
    const k = aKey(f.name, f.lnAddress);
    if (!ex && (f.npub ? seen.has(f.npub) : addrKeys.has(k))) continue;
    const a = toCF(f);
    if (ex) {
      const b = toCF(ex);
      const m = {
        name: a.name ?? b.name,
        npub: a.npub ?? b.npub,
        lnAddress: a.lnAddress ?? b.lnAddress,
        groupName: a.groupName ?? b.groupName,
        groupNamesJson: a.groupNamesJson ?? b.groupNamesJson,
      };
      if ((await runWrite(repo.update(ex.id, m))).ok) v.updated += 1;
    } else {
      const id = ls.createId<"Contact">();
      if (!(await runWrite(repo.insert({ id, ...a }))).ok) continue;
      v.added += 1;
      if (f.npub) seen.add(f.npub);
      else addrKeys.add(k);
    }
  }
  if (ready) {
    for (const item of oR) {
      const d = decO(item);
      if (Option.isSome(d)) {
        await impO(d.value);
        v.operations += 1;
      }
    }
    const drafts = decP(pR);
    if (Option.isSome(drafts) && drafts.value.length)
      v.proofs += await impP(drafts.value);
    const legacy = tR.flatMap((item) => {
      const rec = C.asRecord(item);
      const tok = String(rec?.token ?? "").trim();
      if (!rec || !tok) return [];
      const state =
        cs.normalizeCashuTokenState(rec.state) ?? cs.CASHU_TOKEN_STATE_ACCEPTED;
      const orig = clean(rec.rawToken, 100000) ?? tok;
      const row = decL({
        id: createCashuTokenId(tok),
        originalTokenText: orig,
        tokenText: tok,
        state,
        error: clean(rec.error),
        createdAt: C.nowSeconds(),
      });
      return Option.isSome(row) ? [row.value] : [];
    });
    if (legacy.length) v.proofs += (await impL(legacy)).proofs;
  }
  if (!Object.values(v).some(Boolean)) return p.pushToast(p.t("importNothing"));
  p.pushToast(
    p
      .t("importDone")
      .replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? "")),
  );
};
export const useAppDataTransfer = <T extends ImpC>(params: Params<T>) => {
  const ref = M.useLatest(params);
  return useMemo(
    () => ({
      exportAppData: () => runExport(ref.current),
      handleImportAppDataFilePicked: (f: Picked | null) =>
        runImport(ref.current, f),
    }),
    [ref],
  );
};
export const useAppPreferences = () => {
  const { kv } = LR.useAtomValue(platformAtom);
  const xs = LR.useAtomValue(Sh.allowedDisplayCurrenciesAtom);
  useEffect(
    () =>
      kv.setItem(C.DISPLAY_ALLOWED_CURRENCIES_STORAGE_KEY, JSON.stringify(xs)),
    [kv, xs],
  );
};
export const useDisplaySettings = () => {
  const [{ decimalAmountInputEnabled, displayCurrency }, setPrefs] = LR.useAtom(
    Sh.displayPrefsAtom,
  );
  const repo = M.useSettingsRepository();
  const setAllowedDisplayCurrencies = useCallback(
    (next: C.DisplayCurrency[]) => {
      const sum = `Display currencies set to ${next.join(", ")}`;
      log("settings.displayCurrencies", sum, { displayCurrencies: next });
      return runWrite(repo.set("displayCurrencies", next));
    },
    [repo],
  );
  const toggleDecimalAmountInput = () =>
    setPrefs((p) => ({
      ...p,
      decimalAmountInputEnabled: !p.decimalAmountInputEnabled,
    }));
  return {
    decimalAmountInputEnabled,
    displayCurrency,
    setAllowedDisplayCurrencies,
    toggleDecimalAmountInput,
  };
};
export const useDisplayCurrencyGuard = () => {
  const allowed = LR.useAtomValue(Sh.allowedDisplayCurrenciesAtom);
  const [{ displayCurrency }, setPrefs] = LR.useAtom(Sh.displayPrefsAtom);
  useEffect(() => {
    if (!allowed.includes(displayCurrency))
      setPrefs((p) => ({ ...p, displayCurrency: allowed[0] ?? "sat" }));
  }, [allowed, displayCurrency, setPrefs]);
};
export const useSeenReceiptsSetting = () => {
  const [at, setAt] = LR.useAtom(Sh.seenReceiptsEnabledAtSecAtom);
  const toggleSendReadReceipts = () =>
    setAt((c) => (c === null ? C.nowSeconds() : null));
  return { sendReadReceiptsEnabled: at !== null, toggleSendReadReceipts };
};
export const useEvoluErrorType = () =>
  LR.useAtomValue(es.evoluLastErrorAtom)?.type ?? null;
export const useEvoluReloadRequired = () => useEvoluServers().reloadRequired;
export const useEvoluSettings = () => {
  const sv = useEvoluServers();
  const err = LR.useAtomValue(es.evoluLastErrorAtom);
  const info = LR.useAtomValue(es.evoluDatabaseInfoAtom);
  const rot = M.useShardRotation();
  const [newEvoluServerUrl, setNewEvoluServerUrl] = LR.useAtom(
    es.newEvoluServerUrlAtom,
  );
  const armed = LR.useAtomValue(es.evoluClearArm.valueAtom) !== null;
  const arm = LR.useAtomValue(es.evoluClearArm.commandsAtom);
  const cmds = LR.useAtomValue(es.evoluStorageCommandsAtom);
  const { setStatus, t, toast } = M.useUi();
  const requestClearDatabase = () => {
    if (armed) {
      arm.disarm();
      return void cmds?.read().wipeEvoluStorage();
    }
    arm.arm(true);
    const noBak = sv.configuredUrls.every(sv.isOffline);
    toast(
      noBak
        ? `${t("evoluNoBackupWarning")} ${t("deleteArmedHint")}`
        : t("deleteArmedHint"),
    );
  };
  return {
    clearDatabaseArmed: armed,
    evoluErrorType: err?.type ?? null,
    evoluHasError: err !== null,
    evoluHistoryCount: info.historyCount,
    evoluServerStatusByUrl: sv.statusByUrl,
    evoluServerUrls: sv.configuredUrls,
    evoluShards: M.useShardSummaries(),
    evoluSyncOwnerIds: M.useSyncOwnerIds(),
    evoluTableCounts: info.tableCounts,
    evoluWipeStorageIsBusy: LR.useAtomValue(es.evoluWipeBusyAtom),
    isEvoluServerOffline: sv.isOffline,
    isEvoluServerRecommended: sv.isRecommended,
    newEvoluServerUrl,
    requestClearDatabase,
    requestRotateShard: rot.rotate,
    rotatingShardScope: rot.busyScope,
    saveEvoluServerUrls: sv.setServerUrls,
    setEvoluServerOffline: sv.setServerOffline,
    setNewEvoluServerUrl,
    setStatus,
    syncOwnerId: M.useAppOwnerId(),
  };
};
export const useEvoluStatusSummary = () => {
  const {
    activeUrls: act,
    configuredUrls,
    statusByUrl: st,
  } = useEvoluServers();
  const hasErr = LR.useAtomValue(es.evoluLastErrorAtom) !== null;
  const ok = Boolean(M.useAppOwnerId()) && !hasErr && act.length > 0;
  const cnt = act.filter((u) => st[u] === "connected").length;
  const status: "checking" | "connected" | "disconnected" = !ok
    ? "disconnected"
    : cnt > 0
      ? "connected"
      : act.some((u) => (st[u] ?? "checking") === "checking")
        ? "checking"
        : "disconnected";
  return {
    evoluConnectedServerCount: cnt,
    evoluOverallStatus: status,
    evoluServerUrls: configuredUrls,
  };
};
const same = (
  ok: (u: string) => boolean,
  a: readonly string[],
  b: readonly string[],
) => {
  const sA = new Set(a.filter(ok).map(C.relayIdentity));
  const sB = new Set(b.filter(ok).map(C.relayIdentity));
  return sA.size === sB.size && [...sA].every((id) => sB.has(id));
};
const newest = (l: {
  relaysUpdatedAt: number | null;
  dmRelaysUpdatedAt: number | null;
}) => Math.max(l.relaysUpdatedAt ?? 0, l.dmRelaysUpdatedAt ?? 0);
const sKey = (npub: string, urls: readonly string[]) =>
  `${npub}|${[...new Set(urls.map((u) => u.trim()).filter(Boolean))].sort().join(",")}`;
const REC_URL = "https://linky.fit/recommended-relays";
export const useRelayDomain = (p: {
  currentNpub: string | null;
  currentNsec: string | null;
  networkEnabled: boolean;
  selectedRelayUrl: string | null;
  openRelays: () => void;
  usesEnvRelays: boolean;
  setStatus: (value: string | null) => void;
  t: Translate;
}): void => {
  const {
    currentNpub: npub,
    currentNsec: nsec,
    networkEnabled: net,
    selectedRelayUrl: sel,
    usesEnvRelays: env,
  } = p;
  const [newUrl, setNewUrl] = LR.useAtom(rm.newRelayUrlAtom);
  const { kv, config: cfg } = LR.useAtomValue(platformAtom);
  const rs = useMemo(
    () => C.makeNostrRelays(cfg.nostrRelays),
    [cfg.nostrRelays],
  );
  const nTrim = (nsec ?? "").trim();
  const pk = nTrim ? (LS.identityFromNsec(nTrim)?.pubkey ?? null) : null;
  const [recR, setRecR] = LR.useAtom(rm.recommendedRelaysAtom);
  const [urls, setUrls] = LR.useAtom(rm.nostrRelayUrlsAtom);
  const [pendDel, setPendDel] = LR.useAtom(rm.pendingRelayDeleteUrlAtom);
  const { publishRelayLists, fetchOwnRelayLists } = LR.useLinkstrCommands();
  const synced = useRef<string | null>(null);
  const [attempt, retrySync] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!net || env) return;
    const ac = new AbortController();
    const go = async () => {
      try {
        const res = await fetch(REC_URL);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const got = Schema.decodeUnknownSync(C.RecommendedRelayLists)(
          await res.json(),
        );
        const next = C.withFetchedRecommendedRelays(
          C.loadRecommendedRelays(kv, cfg.recommendedRelays),
          got,
        );
        C.saveRecommendedRelays(kv, next);
        const sum = "Fetched the recommended Nostr and Evolu relays";
        log("recommendedRelays.fetched", sum, next);
        if (!ac.signal.aborted)
          setRecR((c) =>
            JSON.stringify(c) === JSON.stringify(next) ? c : next,
          );
      } catch (error) {
        const sum =
          "Fetching the recommended relays failed; using the cached list";
        log("recommendedRelays.fetchFailed", sum, { error });
      }
    };
    void go();
    const id = setInterval(() => void go(), 86_400_000);
    return () => {
      ac.abort();
      clearInterval(id);
    };
  }, [cfg.recommendedRelays, env, kv, net, setRecR]);
  useEffect(() => {
    const cached = pk ? rs.loadCachedRelayLists(kv, pk)?.relayUrls : undefined;
    const next = rs.withRecommendedNostrRelays([...(cached ?? [])], recR);
    setUrls((cur) => (same(rs.isRelayUrl, cur, next) ? cur : next));
  }, [kv, pk, recR, rs, setUrls]);
  useEffect(() => {
    if (!pendDel) return;
    const id = setTimeout(() => setPendDel(null), 5000);
    return () => clearTimeout(id);
  }, [pendDel, setPendDel]);
  const pubLists = async (xs: string[]) => {
    if (!nsec) throw new Error("Missing nsec");
    const u = [...new Set(xs.map((x) => x.trim()))].filter(rs.isRelayUrl);
    const relays = u.map(
      (relay) => new LS.RelayListEntry({ relay, marker: null }),
    );
    const ex = await publishRelayLists(
      new LS.RelayListsDraft({ relays, dmRelays: u }),
    );
    if (Exit.isFailure(ex)) throw new Error("relay list publish failed");
    return ex.value;
  };
  const saveC = (
    relayUrls: readonly string[],
    rAt: number | null,
    dmAt: number | null,
  ) =>
    pk &&
    rs.saveCachedRelayLists(kv, pk, {
      relayUrls,
      relaysUpdatedAt: rAt,
      dmRelaysUpdatedAt: dmAt,
    });
  const syncRef = M.useLatest(async (sig: AbortSignal, onRetry: () => void) => {
    if (!npub) return;
    let pub = false;
    try {
      const ex = await fetchOwnRelayLists();
      if (Exit.isFailure(ex)) throw new Error("relay list fetch failed");
      const l = ex.value;
      const rU = [...new Set((l.relays ?? []).map((e) => e.relay))];
      const dmU = [...new Set(l.dmRelays ?? [])];
      const pubU = rU.length ? rU : dmU;
      if (sig.aborted) return;
      const c = pk ? rs.loadCachedRelayLists(kv, pk) : null;
      const src =
        !pubU.length || (c && newest(l) < newest(c))
          ? (c?.relayUrls ?? [])
          : pubU;
      const next = rs.withRecommendedNostrRelays(src, recR);
      if (same(rs.isRelayUrl, rU, next) && same(rs.isRelayUrl, dmU, next)) {
        saveC(next, l.relaysUpdatedAt, l.dmRelaysUpdatedAt);
      } else {
        pub = true;
        const r = await pubLists(next);
        if (sig.aborted) return;
        saveC(next, r.relayList.sentAt, r.dmRelayList.sentAt);
        const links = { wrap: [r.relayList.eventId, r.dmRelayList.eventId] };
        const sum =
          "Published the Nostr relay lists with the recommended relays";
        const pl = { relayUrls: next, previousRelayUrls: pubU };
        log("relayList.reconciled", sum, pl, links);
      }
      synced.current = sKey(npub, next);
      setUrls((cur) => (same(rs.isRelayUrl, cur, next) ? cur : next));
    } catch (error) {
      if (sig.aborted) return;
      synced.current = null;
      if (pub) onRetry();
      log("relayList.syncFailed", "Relay list sync from relays failed", {
        error,
      });
    }
  });
  useEffect(() => {
    if (!net || !npub || !nsec || synced.current === sKey(npub, urls)) return;
    const ac = new AbortController();
    let t: ReturnType<typeof setTimeout> | undefined;
    void syncRef.current(ac.signal, () => {
      t = setTimeout(retrySync, 30_000);
    });
    return () => {
      ac.abort();
      clearTimeout(t);
    };
  }, [attempt, net, npub, nsec, recR, syncRef, urls]);
  const commit = (next: string[]) => {
    if (npub) synced.current = sKey(npub, next);
    setUrls(next);
    const now = C.nowSeconds();
    saveC(next, now, now);
    void pubLists(next).catch((error) =>
      log("relayList.publishFailed", "Publishing the relay list failed", {
        error,
        relayCount: next.length,
      }),
    );
    p.openRelays();
  };
  const err = (k: "fillAtLeastOne" | "invalidRelayUrl") =>
    p.setStatus(`${p.t("errorPrefix")}: ${p.t(k)}`);
  M.useProvideOwnerCommands(rm.relayCommandsAtom, {
    saveNewRelay: () => {
      const url = newUrl.trim();
      if (!url) return err("fillAtLeastOne");
      if (!rs.isRelayUrl(url)) return err("invalidRelayUrl");
      const eq = (r: string) => C.relayIdentity(r) === C.relayIdentity(url);
      if (urls.some(eq)) return p.openRelays();
      const cur = C.loadRecommendedRelays(kv, cfg.recommendedRelays);
      if (cur.retiredNostr.some(eq)) {
        const next = {
          ...cur,
          retiredNostr: cur.retiredNostr.filter((r) => !eq(r)),
        };
        C.saveRecommendedRelays(kv, next);
        setRecR(next);
      }
      setNewUrl("");
      commit([...urls, url]);
    },
    requestDeleteSelectedRelay: () => {
      if (!sel || rs.isRecommendedNostrRelay(sel, recR)) return;
      if (urls.length <= 1) return err("fillAtLeastOne");
      if (pendDel === sel) {
        setPendDel(null);
        return commit(urls.filter((u) => u !== sel));
      }
      setPendDel(sel);
      p.setStatus(p.t("deleteArmedHint"));
    },
  });
};
type Health = ReadonlyMap<string, LS.RelayHealthState>;
type Dot = "checking" | "connected" | "disconnected";
const EMPTY: Health = new Map();
export const useRelayHealth = (): Health => {
  const r = LR.useAtomValue(LR.relayHealthAtom);
  return LR.AsyncResult.isSuccess(r) ? r.value : EMPTY;
};
export const relayDotState = (h?: LS.RelayHealthState): Dot =>
  !h || h.state === "connecting"
    ? "checking"
    : h.state === "connected"
      ? "connected"
      : "disconnected";
export const countConnectedRelays = (urls: readonly string[], h: Health) =>
  urls.filter((u) => h.get(u)?.state === "connected").length;
export const overallRelayStatus = (urls: readonly string[], h: Health): Dot =>
  !urls.length
    ? "disconnected"
    : countConnectedRelays(urls, h) > 0
      ? "connected"
      : urls.some((u) => relayDotState(h.get(u)) === "checking")
        ? "checking"
        : "disconnected";
export const useTiltSetting = (ask: () => Promise<boolean>) => {
  const reg = M.useRegistry();
  const [on, setOn] = LR.useAtom(Sh.showProfileQrOnTiltAtom);
  const toggleShowProfileQrOnTilt = async () => {
    if (reg.get(Sh.motionPermissionPendingAtom)) return;
    reg.set(Sh.motionPermissionPendingAtom, true);
    const next = on ? false : await ask();
    setOn(next);
    reg.set(Sh.motionPermissionPendingAtom, false);
    const sum = `Tilt to show profile ${next ? "enabled" : "disabled"}`;
    const pl = { enabled: next, permissionGranted: on ? null : next };
    log("profileShare.tiltSettingChanged", sum, pl);
  };
  return { showProfileQrOnTiltEnabled: on, toggleShowProfileQrOnTilt };
};
const keyOf = (c: { contactId: string; archivedAtSec: number }) =>
  `${c.contactId}:${c.archivedAtSec}`;
export const useConversationArchiveMigration = (p: {
  readonly contactRows: readonly ls.ContactRecord[];
  readonly contactsRepository: Pick<ls.ContactsRepository, "archive">;
  readonly conversationRows: readonly ls.ConversationRecord[];
  readonly hydrated: boolean;
}) => {
  const repo = M.useLatest(p.contactsRepository);
  // Rows read back after the write can lag behind it; avoid repeating the copy.
  const copied = useRef(new Set<string>());
  useEffect(() => {
    if (!p.hydrated) return;
    const copies = archivesToCopy(p.contactRows, p.conversationRows).filter(
      (c) => !copied.current.has(keyOf(c)),
    );
    if (!copies.length) return;
    copies.forEach((c) => copied.current.add(keyOf(c)));
    const fx = Effect.forEach(
      copies,
      (c) => repo.current.archive(c.contactId, c.archivedAtSec),
      { discard: true },
    );
    void runWrite(fx).then((out) => {
      if (!out.ok)
        return copies.forEach((c) => copied.current.delete(keyOf(c)));
      const sum = `Copied ${copies.length} conversation archives onto their contacts`;
      const links = {
        contact: copies.map((c) => c.contactId),
        conversation: copies.map((c) => c.conversationId),
      };
      M.emitMig("ArchiveCopiedToContact", sum, { copies }, links);
    });
  }, [p.contactRows, p.conversationRows, p.hydrated, repo]);
};
export interface LaneMigrationPlatform {
  readonly kv: KeyValuePort;
  readonly keyValueStore: Layer.Layer<linkshu.KeyValueStore>;
  readonly readSlip39Seed: () => Promise<string | null>;
}
type S = readonly string[];
type Opened = ReturnType<typeof useOpenedEvolu>;
type Reg = ReturnType<typeof M.useRegistry>;
type IngestCnt = { ingested: number; skipped: number };
const ep = Effect.runPromise;
const noC = { cache: false } as const;
const now = Date.now;
const load = lm.loadLegacyRows;
const cntQ = lm.createLegacyChangeCountQuery;
const prfQ = lm.createLegacyUnspentProofCopiesQuery;
const emit = (
  tag: string,
  summary: string,
  o: S,
  payload: unknown,
  prf?: S,
) => {
  diag(`migration.lane.${tag}`, { summary, owners: o.length });
  const links = { owner: [...o], ...(prf?.length ? { proof: [...prf] } : {}) };
  M.emitMig(tag, summary, payload, links);
};
const fail =
  (summary: string, warn?: string, tag = "evolu.laneMigrationFailed") =>
  (e: unknown) => {
    if (warn) console.warn(warn, e);
    log(tag, summary, { error: C.getUnknownErrorMessage(e, "unknown") });
  };
const pr = <A>(x: Promise<A>) => Effect.promise(() => x);
const readSnap = (e: LinkyEvolu): Promise<lm.LegacyLaneSnapshot> => {
  const qs = {
    contacts: pr(load(e, lm.contactsAllQuery)),
    messages: pr(load(e, lm.nostrMessagesAllQuery)),
    reactions: pr(load(e, lm.nostrReactionsAllQuery)),
    tokens: pr(load(e, lm.cashuTokensAllQuery)),
    proofs: pr(load(e, lm.cashuProofsAllQuery)),
    operations: pr(load(e, lm.cashuOperationsAllQuery)),
    transactions: pr(load(e, lm.transactionsAllQuery)),
    identities: pr(load(e, lm.nostrIdentitiesAllQuery)),
    ownerMeta: pr(load(e, lm.ownerMetaAllQuery)),
  };
  return ep(Effect.all(qs, { concurrency: "unbounded" }));
};
const waitHyd = async (s: ls.LinkyStore) => {
  if (await ep(s.hydrated)) return;
  await new Promise<void>((res) => {
    let stop = () => {};
    const fin = () => {
      stop();
      res();
    };
    stop = s.subscribeHydration(fin);
    void ep(s.hydrated).then((ok) => {
      if (ok) fin();
    });
  });
};
const waitRelays = ({ evolu: ev, run }: Opened, all: readonly ls.OwnerId[]) => {
  const at = now();
  const st = run.deps.syncState;
  all.forEach((id) => ev.requestSync(id));
  const okR = (r: { type: string; completeAt: number | null }) =>
    r.type === "Complete" && (r.completeAt ?? 0) > at;
  return new Promise<void>((res) => {
    let stop = () => {};
    const check = () => {
      const t = st.get()?.tenants.find((x) => x.name === ev.name);
      if (t?.type !== "Active") return;
      const ok = (id: ls.OwnerId) =>
        t.owners.some(
          (o) =>
            o.ownerId === id &&
            o.type === "Writable" &&
            o.routes.length > 0 &&
            o.routes.every(okR),
        );
      if (!all.every(ok)) return;
      stop();
      res();
    };
    stop = st.subscribe(check);
    check();
  });
};
const coalesced = (
  fn: () => Promise<void>,
  summary: string,
  warn: string,
  tag?: string,
) => {
  let busy = false;
  let dirty = false;
  const onErr = fail(summary, warn, tag);
  return async () => {
    dirty = true;
    if (busy) return;
    busy = true;
    try {
      while (dirty) {
        dirty = false;
        await fn();
      }
    } catch (e: unknown) {
      onErr(e);
    } finally {
      busy = false;
    }
  };
};
const boot = async (
  p: LaneMigrationPlatform,
  op: Opened,
  store: ls.LinkyStore,
  reg: Reg,
) => {
  const { kv, keyValueStore: kvs, readSlip39Seed } = p;
  const { evolu: ev, hasEvoluRelay: hasR, memoryOnly: mem } = op;
  const first = mem || !lm.isLaneMigrationDoneLocally(kv);
  const tBoot = performance.now();
  const ms = () => msSince(tBoot);
  const grace = () => lm.isLaneGracePeriodActive(now());
  const d = (k: string, x: Record<string, unknown>) =>
    diag(`migration.lane.${k}`, x);
  const checkDue = lm.isLaneCheckDue(kv, now());
  d("boot", { firstRun: first, gracePeriodActive: grace(), checkDue });
  if (!first) {
    if (!grace() || !checkDue) return;
    await waitHyd(store);
    d("hydrated", { ms: ms() });
  }
  const t0 = now();
  const graceOn = lm.isLaneGracePeriodActive(t0);
  if (!first && !graceOn) return;
  const seed = (await readSlip39Seed())?.trim() ?? "";
  const idxOf = async () =>
    lm.readLegacyLaneIndexes(
      await load(ev, lm.ownerMetaAllQuery),
      store.appOwner.id,
    );
  const idx0 = await idxOf();
  const lOwners = seed ? await lm.deriveLegacyLaneOwners(seed, idx0) : [];
  const oMap = new Map<ls.OwnerId, ls.Owner>(
    [store.appOwner, ...lOwners].map((o) => [o.id, o]),
  );
  const ids = [...oMap.keys()];
  const syncL = (o: ls.Owner) => hasR && ev.useOwner(o);
  d("ownersDerived", { laneOwners: lOwners.map((o) => o.id), ms: ms() });
  if (graceOn && first) lOwners.forEach(syncL);
  const sTag = first
    ? "LaneMigrationStarted"
    : "LaneGracePeriodReingestStarted";
  const sSum = `${first ? "Migrating" : "Re-ingesting"} ${lOwners.length} owner lanes into shards`;
  emit(sTag, sSum, ids, {
    firstRun: first,
    seedLogin: seed !== "",
    laneOwners: lOwners.length,
    gracePeriodActive: graceOn,
  });
  const cfg = ls.makeSettingsRepository(store);
  const readCh = async () => {
    const [c] = await ev.loadQuery(cntQ(ids), noC);
    const changes = c?.changes ?? 0;
    return { key: lm.laneIngestKey(ids, changes), changes };
  };
  const readRec = async () => {
    await waitHyd(store);
    return ep(cfg.get("legacyLaneChanges"));
  };
  const above = async (n: number) => n > ((await readRec()) ?? 0);
  const pubRec = (n: number) => {
    const go = async () => {
      if (!n || !(await above(n))) return;
      const sh = await ep(
        Effect.all([
          store.visibleShards("messages"),
          store.visibleShards("transactions"),
        ]),
      );
      await waitRelays(op, [...sh.flat().map((s) => s.owner.id), ...ids]);
      if (await above(n)) await ep(cfg.set("legacyLaneChanges", n));
    };
    void go().catch(
      fail("Could not record the ingested legacy lanes for the account"),
    );
  };
  let ingKey = mem ? null : lm.readIngestedLanesKey(kv);
  const ingestLegacyTokens = async (
    rows: readonly linkshu.LegacyTokenRow[],
  ) => {
    const { proofStore, operationStore } = ls.makeWalletRepository(store);
    const bip39Seed = await ep(AtomRegistry.getResult(reg, linkshuSeedAtom));
    const svc = linkshu.linkshuServices({
      bip39Seed,
      keyValueStore: kvs,
      proofStore,
      operationStore,
    });
    const rt = ManagedRuntime.make(svc);
    const fx = Effect.flatMap(linkshu.Tokens, (t) => t.ingestLegacyRows(rows));
    await rt.runPromise(fx).finally(() => rt.dispose());
  };
  const ingest = async ({ key, changes }: { key: string; changes: number }) => {
    const rec = changes > 0 ? await readRec() : null;
    const rep = await lm.runLaneToShardMigration({
      store,
      snapshot: await readSnap(ev),
      legacyOwnerIds: new Set(ids),
      ingestLegacyTokens,
      alreadyIngested: rec !== null && changes <= rec,
    });
    ingKey = key;
    if (!mem) lm.markLanesIngested(kv, key);
    pubRec(changes);
    return { counts: rep.counts, changes, recordedChanges: rec };
  };
  const bootCh = await readCh();
  const bootIng = first || bootCh.key !== ingKey;
  d("ingestKeyRead", { ingest: bootIng, ms: ms() });
  const rep = bootIng ? await ingest(bootCh) : null;
  if (rep !== null) d("ingested", { ms: ms() });
  else if (bootCh.changes > 0) pubRec(bootCh.changes);
  if (!mem) lm.markLaneMigrationDoneLocally(kv);
  const mirrorPass = async () => {
    if (!grace()) return;
    const tp = performance.now();
    const copies = await ev.loadQuery(prfQ(ids), noC);
    const ch = legacyProofsToMarkSpent(copies, copies, new Set(ids));
    const state = ls.NonEmptyString100.orThrow("spent");
    const mark = (id: ls.CashuProofId, owner: ls.Owner) =>
      new Promise<void>((onSuccess, onError) =>
        ev.update("cashuProof", { id, state }, { owner, onSuccess, onError }),
      );
    await Promise.all(
      ch.map((x) => {
        const o = oMap.get(x.ownerId);
        return o ? mark(x.id, o) : undefined;
      }),
    );
    d("mirrorPass", {
      copies: copies.length,
      marked: ch.length,
      ms: msSince(tp),
    });
    if (!ch.length) return;
    const proofIds = ch.map((x) => x.id);
    const pOwners = [...new Set(ch.map((x) => x.ownerId))];
    const sum = `Marked ${ch.length} legacy proofs spent`;
    emit("LaneSpentProofsMirrored", sum, pOwners, { proofIds }, proofIds);
  };
  const mirror = coalesced(
    mirrorPass,
    "Could not mark legacy wallet proofs spent",
    "[linky] legacy spent proof sync failed",
    "evolu.legacySpentProofSyncFailed",
  );
  let idxKey = JSON.stringify(idx0);
  const latePass = async () => {
    if (!grace()) return;
    const idx = await idxOf();
    const nextK = JSON.stringify(idx);
    if (seed && nextK !== idxKey) {
      for (const o of await lm.deriveLegacyLaneOwners(seed, idx)) {
        if (oMap.has(o.id)) continue;
        oMap.set(o.id, o);
        ids.push(o.id);
        syncL(o);
      }
      idxKey = nextK;
      watch();
    }
    const lanes = await readCh();
    d("reingestCheck", { changed: lanes.key !== ingKey });
    if (lanes.key === ingKey) return;
    const ing = await ingest(lanes);
    await mirror();
    emit(
      "LaneGracePeriodReingested",
      "Re-ingested legacy rows received after boot",
      ids,
      ing,
    );
  };
  const reingest = coalesced(
    latePass,
    "Could not ingest late legacy rows",
    "[linky] late lane migration failed",
  );
  let unwatch = () => {};
  const watch = () => {
    unwatch();
    const q1 = nameQuery(cntQ(ids), "legacyLane:changeCount");
    const q2 = nameQuery(prfQ(ids), "legacyLane:unspentProofCopies");
    const stops = [
      ev.subscribeQuery(q1)(() => void reingest()),
      ev.subscribeQuery(q2)(() => void mirror()),
    ];
    unwatch = () => stops.forEach((s) => s());
  };
  if (graceOn) {
    watch();
    if (!first) lOwners.forEach(syncL);
    await mirror();
    if (first) void reingest();
    else lm.markLanesChecked(kv, now());
  }
  const allOwners = [
    ...ids,
    ...(await ep(store.syncOwners())).map((o) => o.id),
  ];
  const durationMs = now() - t0;
  const eAll = (t: string, s: string, pay: unknown) =>
    emit(t, s, allOwners, pay);
  if (rep === null) {
    const sum = `Owner lanes unchanged since the last ingest; checked in ${durationMs} ms`;
    return eAll("LaneGracePeriodUnchanged", sum, { durationMs });
  }
  if (first) {
    const sc: Record<string, Record<string, IngestCnt>> = {};
    for (const { scope, table, ingested, skipped } of rep.counts)
      (sc[scope] ??= {})[table] = { ingested, skipped };
    for (const [scope, tables] of Object.entries(sc)) {
      const n = Object.values(tables).reduce((a, c) => a + c.ingested, 0);
      eAll(
        "LaneMigrationScopeIngested",
        `Migrated ${n} ${scope} rows into the active shard`,
        { scope, tables },
      );
    }
  }
  const tag = first ? "LaneMigrationDone" : "LaneGracePeriodReingested";
  const sum = `Owner lanes ${first ? "migrated" : "re-ingested"} in ${durationMs} ms`;
  eAll(tag, sum, {
    firstRun: first,
    durationMs,
    gracePeriodActive: graceOn,
    ...rep,
  });
};
let bootRun: Promise<void> | null = null;
const MIGRATING_MAX_MS = 15_000;
export const useLaneToShardMigration = (p: LaneMigrationPlatform) => {
  const store = M.useLinkyStore();
  const op = useOpenedEvolu();
  const reg = M.useRegistry();
  const [mig, setMig] = useState(
    () => op.memoryOnly || !lm.isLaneMigrationDoneLocally(p.kv),
  );
  useEffect(() => {
    if (!mig) return;
    const sum = `Migrating screen gave way after ${MIGRATING_MAX_MS / 1000} s; the lanes are ingested once an Evolu relay answers`;
    const t = setTimeout(() => {
      log("evolu.laneMigrationScreenReleased", sum, {
        waitedMs: MIGRATING_MAX_MS,
      });
      setMig(false);
    }, MIGRATING_MAX_MS);
    return () => clearTimeout(t);
  }, [mig]);
  useEffect(() => {
    const ac = new AbortController();
    const err = fail(
      "Owner lane migration failed; retrying on the next launch",
      "[linky] lane migration failed",
    );
    bootRun ??= boot(p, op, store, reg).catch(err);
    void bootRun.then(() => !ac.signal.aborted && setMig(false));
    return () => ac.abort();
  }, [op, p, reg, store]);
  return mig;
};
const PREFIX = `${C.LOCAL_NOSTR_MESSAGES_STORAGE_KEY_PREFIX}.`;
const keysOf = (m: C.LocalNostrMessage) =>
  [
    C.trimString(m.wrapId),
    mh.getLocalNostrMessageClientKey(m),
    mh.getLocalNostrMessageRumorKey(m),
  ].flatMap((v, i) => (v ? [`${i}:${v}`] : []));
export const useLegacyLocalMessagesImport = (p: {
  readonly chatWrites: Pick<ChatWrites, "storeMessage">;
  readonly hydrated: boolean;
  readonly kv: KeyValuePort;
  readonly loadedMessageRows: unknown;
  readonly nostrMessagesLocal: readonly C.LocalNostrMessage[];
}) => {
  const ref = M.useLatest(p);
  const done = useRef(false);
  useEffect(() => {
    const c = ref.current;
    if (!c.hydrated || c.loadedMessageRows === null || done.current) return;
    done.current = true;
    const seen = new Set(
      mh.dedupeNostrMessagesByPriority(c.nostrMessagesLocal).flatMap(keysOf),
    );
    for (const key of c.kv.keys()) {
      if (!key.startsWith(PREFIX) || key.includes(".overlay.")) continue;
      const owner = key.slice(PREFIX.length);
      if (!owner) continue;
      const migKey = `linky.messages_evolu_migrated_v1:${owner}`;
      if (c.kv.getItem(migKey) !== "1") {
        const raw = C.readKvJson(c.kv, key, Schema.Array(C.UnknownRecord), []);
        const legacy = mh.dedupeNostrMessagesByPriority(
          raw.map(norm).filter((m): m is C.LocalNostrMessage => Boolean(m)),
        );
        for (const m of legacy) {
          const ks = keysOf(m);
          if (ks.some((k) => seen.has(k))) continue;
          const status =
            C.trimString(m.status) === "pending" ? "pending" : "sent";
          if (c.chatWrites.storeMessage({ ...m, status }))
            ks.forEach((k) => seen.add(k));
        }
        c.kv.setItem(migKey, "1");
      }
      c.kv.removeItem(key);
    }
  }, [p.hydrated, p.loadedMessageRows, ref]);
};
export const useOfflinePaymentQueueDrain = (p: {
  readonly appOwnerId: string | null;
  readonly failedNotice: string;
  readonly hydrated: boolean;
  readonly kv: KeyValuePort;
  readonly updateLocalNostrMessage: C.UpdateLocalNostrMessage;
  readonly withTabLock: <T>(key: string, fn: () => Promise<T>) => Promise<T>;
}) => {
  const ref = M.useLatest(p);
  const started = useRef<string | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c.hydrated || !c.appOwnerId || started.current === c.appOwnerId)
      return;
    started.current = c.appOwnerId;
    const key = `${C.LOCAL_PENDING_PAYMENTS_STORAGE_KEY_PREFIX}.${c.appOwnerId}`;
    const take = async () => {
      if (c.kv.getItem(key) === null) return [];
      const rows = C.readKvJson(c.kv, key, Schema.Array(C.UnknownRecord), []);
      c.kv.removeItem(key);
      return rows.flatMap((e) => C.trimString(e.messageId) || []);
    };
    void c.withTabLock(C.LOCAL_PENDING_PAYMENTS_LOCK, take).then((ids) => {
      if (!ids.length) return;
      const patch = {
        content: c.failedNotice,
        status: "sent" as const,
        localOnly: true,
      };
      ids.forEach((id) => void c.updateLocalNostrMessage(id, patch));
      const sum = `Dropped ${ids.length} payments an older release queued offline`;
      log(
        "payment.offlineQueueDropped",
        sum,
        { dropped: ids.length },
        { message: ids },
      );
    });
  }, [p.appOwnerId, p.hydrated, ref]);
};
export const useUnknownSenderOverlayMigration = (p: {
  readonly appOwnerId: string | null;
  readonly hydrated: boolean;
  readonly kv: KeyValuePort;
  readonly unknownSenders: Pick<ls.UnknownSendersRepository, "insertIfAbsent">;
}) => {
  const ref = M.useLatest(p);
  const started = useRef<string | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c.hydrated || !c.appOwnerId || started.current === c.appOwnerId)
      return;
    const key = lm.unknownSenderOverlayKey(c.appOwnerId);
    if (c.kv.getItem(key) === null) return;
    started.current = c.appOwnerId;
    const raw = C.readKvJson(c.kv, key, Schema.Array(C.UnknownRecord), []);
    const rows = lm.overlayRowsToImport(raw, (pk) => isBlockedPubkey(c.kv, pk));
    let imported = 0;
    const fx = Effect.forEach(
      rows,
      (r) =>
        Effect.map(c.unknownSenders.insertIfAbsent(r), (w) => {
          if (w) imported += 1;
        }),
      { discard: true },
    );
    void runWrite(fx).then((out) => {
      if (!out.ok) return void (started.current = null);
      c.kv.removeItem(key);
      const sum = `Imported ${imported} of ${rows.length} unknown-sender messages from this device's overlay`;
      const links = {
        message: rows.map((r) => r.id),
        pubkey: [...new Set(rows.map((r) => r.peerPubkey))],
      };
      M.emitMig(
        "UnknownSenderOverlayImported",
        sum,
        { overlay: rows.length, imported },
        links,
      );
    });
  }, [p.appOwnerId, p.hydrated, ref]);
};
const useConfirmFlow = <P>(
  pA: Atom.Writable<P | null, P | null>,
  bA: Atom.Writable<boolean, boolean>,
  dA: Atom.Writable<boolean, boolean>,
) => {
  const [p, setP] = LR.useAtom(pA);
  const [busy, setB] = LR.useAtom(bA);
  const [done, setD] = LR.useAtom(dA);
  const tm = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(tm.current), []);
  const finish = () => {
    clearTimeout(tm.current);
    setD(true);
    tm.current = setTimeout(() => (setD(false), setP(null)), 2400);
  };
  return { p, setP, busy, setB, done, finish };
};
const logAuth = (k: string, v: string, p: LnurlAuthPreview, error?: string) => {
  const pl = { action: p.action, domain: p.domain, ...(error && { error }) };
  log(`lnurlAuth.${k}`, `LNURL-auth ${p.action} ${v} ${p.domain}`, pl, {
    lnurlAuthChallenge: p.k1,
  });
};
export const useLnurlAuth = (s: {
  currentNsec: string | null;
  lnurlProxyOrigin: () => string | null;
  setStatus: (status: string | null) => void;
  t: Translate;
}) => {
  const { p, setP, busy, setB, done, finish } = useConfirmFlow(
    Sh.pendingLnurlAuthAtom,
    Sh.lnurlAuthBusyAtom,
    Sh.lnurlAuthDoneAtom,
  );
  return {
    lnurlAuthIsBusy: busy,
    lnurlAuthIsDone: done,
    pendingLnurlAuthConfirmation: p,
    requestLnurlAuthConfirmation: (x: LnurlAuthPreview) =>
      void (logAuth("requested", "requested by", x), setP(x)),
    closeLnurlAuthConfirmation: () => void (!busy && !done && setP(null)),
    confirmLnurlAuth: async () => {
      if (!p || busy || done) return;
      const { t, currentNsec: nsec, lnurlProxyOrigin: proxyOrigin } = s;
      const err = (m: string) => s.setStatus(`${t("errorPrefix")}: ${m}`);
      if (!nsec) return err(t("lnurlAuthUnavailable"));
      setB(true);
      try {
        await submitLnurlAuth({ nsec, preview: p, proxyOrigin });
        finish();
        logAuth("approved", "accepted by", p);
      } catch (e) {
        const msg = C.getUnknownErrorMessage(e, t("lnurlAuthFailed"));
        void (err(msg), logAuth("failed", "failed at", p, msg));
      } finally {
        setB(false);
      }
    },
  };
};
const FAIL: Partial<Record<string, I18nKey>> = {
  LinkstrNotConfigured: "siteLoginUnavailable",
  NostrConnectAckNotDelivered: "siteLoginUnreachable",
  NostrConnectRelaysUnreachable: "siteLoginUnreachable",
  NostrConnectRequestRefused: "siteLoginRefused",
  NostrConnectTimedOut: "siteLoginTimedOut",
  SiteLoginNotDelivered: "siteLoginUnreachable",
};
type Rec = Record<string, unknown>;
type Links = Record<string, string>;
type Req = SL.SiteLoginRequest;
export type SiteLoginResult = ReturnType<typeof useSiteLogin>;
const logL = (l: Req, ev: string, tpl: string, ex?: Rec, el?: Links) => {
  const { audience, name } = SL.describeSiteLogin(l);
  let links: Links;
  let p: Rec;
  let tag = "nostrConnectLogin";
  if (l.channel === "linkauth") {
    const { delivery: d, domain: dm, nonce } = l.login;
    tag = "linkauthLogin";
    links = { linkauthNonce: nonce };
    p = { audience, name, delivery: d.kind, relays: dm.relays.length };
  } else {
    const { clientPubkey, image, perms, relays, url } = l.request;
    links = { pubkey: clientPubkey };
    p = { name, url, image, perms, relays };
  }
  const sum = tpl.replace("{s}", audience ?? name ?? "an unnamed site");
  log(`${tag}.${ev}`, sum, { ...p, ...ex }, { ...links, ...el });
};
const logR = (r: LA.ResolveLinkauthResult, o: string | null, n?: string) => {
  const sum = r.ok
    ? `Verified ${o ?? "site"}`
    : `Refused login link: ${r.reason}`;
  const pl = r.ok
    ? {
        origin: o,
        outcome: "verified",
        name: r.login.domain.name,
        relays: r.login.domain.relays.length,
        delivery: r.login.delivery.kind,
      }
    : { origin: o, outcome: r.reason, detail: r.detail };
  log("linkauthLogin.resolved", sum, pl, n ? { linkauthNonce: n } : {});
};
export const useSiteLogin = (s: {
  fetchDomain?: (origin: string) => Promise<LA.FetchDomainResult>;
  isRelayUrl: (url: string) => url is LS.RelayUrl;
  navigate: (url: string) => void;
  handOff?: (url: string) => Promise<void>;
  resolve?: (text: string) => Promise<LA.ResolveLinkauthResult>;
  setStatus: (status: string | null) => void;
  t: Translate;
}) => {
  const cmds = LR.useLinkstrCommands();
  const { p, setP, busy, setB, done, finish } = useConfirmFlow(
    Sh.pendingSiteLoginAtom,
    Sh.siteLoginBusyAtom,
    Sh.siteLoginDoneAtom,
  );
  const resRef = useRef(0);
  const offer = (l: Req, ex?: Rec) =>
    void (logL(l, "requested", "Login requested by {s}", ex), setP(l));
  return {
    pendingSiteLoginConfirmation: p,
    siteLoginIsBusy: busy,
    siteLoginIsDone: done,
    requestSiteLoginConfirmation: async (l: Req) => {
      const res = ++resRef.current;
      const o = l.channel === "relay" ? LS.linkauthAudience(l.request) : null;
      if (o === null) return offer(l);
      setP({ channel: "checking", origin: o });
      const pub = await (s.fetchDomain ?? LA.fetchDomainDocument)(o);
      if (res !== resRef.current) return;
      if (!pub.ok) return offer(l, { domainDocument: pub.reason });
      const why = `Refused a Nostr Connect login to ${o}: it supports Linky login`;
      logL(l, "refused", why, { domainName: pub.domain.name });
      setP({ channel: "refused", origin: o, reason: "linkauth-available" });
    },
    requestLinkauthLogin: async (text: string) => {
      if (!LA.isLinkauthLink(text)) return;
      const res = ++resRef.current;
      const link = LA.parseLinkauthLink(text);
      const o = link?.audience ?? null;
      if (o !== null) setP({ channel: "checking", origin: o });
      const r = await (s.resolve ?? LA.resolveLinkauthLink)(text);
      if (res !== resRef.current) return;
      logR(r, o, link?.nonce);
      if (r.ok) return offer({ channel: "linkauth", login: r.login });
      const reason =
        r.reason === "not-a-linkauth-link" ? "malformed-link" : r.reason;
      setP({ channel: "refused", origin: o, reason });
    },
    closeSiteLoginConfirmation: () => {
      if (busy || done || !p) return;
      resRef.current += 1;
      setP(null);
      if (p.channel !== "linkauth") return;
      logL(p, "denied", "Login denied for {s}");
      const d = p.login.delivery;
      if (d.kind === "callback")
        s.navigate(LA.buildCallbackUrl(d.url, "denied"));
    },
    confirmSiteLogin: async () => {
      if (!p || busy || done) return;
      if (p.channel === "checking" || p.channel === "refused") return;
      if (SL.describeSiteLogin(p).audience === null) return;
      const ok = (ex: Rec, el?: Links, after?: () => void) => {
        setB(false);
        finish();
        logL(p, "approved", "Login sent to {s}", ex, el);
        after?.();
      };
      const no = (cause: Cause.Cause<{ _tag: string }>) => {
        setB(false);
        const e = Option.getOrNull(Cause.findErrorOption(cause));
        const key = (e && FAIL[e._tag]) ?? "siteLoginFailed";
        s.setStatus(`${s.t("errorPrefix")}: ${s.t(key)}`);
        const err = e ?? Cause.pretty(cause);
        logL(p, "failed", "Login failed at {s}", { error: err });
      };
      setB(true);
      if (p.channel === "relay") {
        const ex = await cmds.nostrConnectLogin(p.request);
        if (!Exit.isSuccess(ex)) return no(ex.cause);
        const { signedKind, authorizedDevice } = ex.value;
        return ok({ signedKind, authorizedDevice });
      }
      const { delivery: d, template } = p.login;
      const sg = await cmds.run(SL.signSiteLoginAsIdentity(template));
      if (!Exit.isSuccess(sg)) return no(sg.cause);
      if (d.kind === "callback") {
        const url = LA.buildCallbackUrl(d.url, sg.value);
        if (!s.handOff) return ok({}, undefined, () => s.navigate(url));
        try {
          await s.handOff(url);
          return ok({});
        } catch {
          return no(Cause.fail({ _tag: "SiteLoginHandoffFailed" }));
        }
      }
      const req = { assertion: sg.value, isRelayUrl: s.isRelayUrl, ...d };
      const sn = await cmds.run(SL.deliverSiteLogin(req));
      if (!Exit.isSuccess(sn)) return no(sn.cause);
      const rs = sn.value.results.map(({ accepted, relay }) => ({
        accepted,
        relay,
      }));
      ok({ results: rs }, { wrap: sn.value.wrapId });
    },
  };
};
