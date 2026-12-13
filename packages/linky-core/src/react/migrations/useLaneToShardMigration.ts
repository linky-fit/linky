// Only code allowed to read legacy lane tables or mirror terminal
// cashuProof.state = spent back (never copy new proofs or spendable states).
// Removal gate in linky-core/src/react/migrations/AGENTS.md.
import * as linkshu from "@linky-fit/linkshu";
import * as ls from "@linky-fit/linksync";
import type { LinkyEvolu } from "@linky-fit/linksync/evolu";
import { Effect, type Layer, ManagedRuntime } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { useEffect, useState } from "react";
import { diag, msSince } from "../../diagnostics/diagnosticsLog";
import { nameQuery } from "../../diagnostics/evoluDiagnostics";
import { reportAppLog } from "../../inspector/appLog";
import * as lm from "../../lib/laneToShardMigration";
import * as lq from "../../lib/legacyLaneQueries";
import { legacyProofsToMarkSpent } from "../../lib/legacySpentProofs";
import type { KeyValuePort } from "../../platform/ports";
import { linkshuSeedAtom } from "../../state/linkshu/runtime";
import { getUnknownErrorMessage } from "../../utils/unknown";
import { emitInspector, useRegistry } from "../helpers";
import { useOpenedEvolu } from "../settings/evolu";
import { useLinkyStore } from "../useLinksync";

export interface LaneMigrationPlatform {
  readonly kv: KeyValuePort;
  readonly keyValueStore: Layer.Layer<linkshu.KeyValueStore>;
  readonly readSlip39Seed: () => Promise<string | null>;
}
type S = readonly string[];
type Opened = ReturnType<typeof useOpenedEvolu>;
type Reg = ReturnType<typeof useRegistry>;
type Cnt = { ingested: number; skipped: number };
const ep = Effect.runPromise;
const noC = { cache: false } as const;
const now = Date.now;
const load = lq.loadLegacyRows;
const cntQ = lq.createLegacyChangeCountQuery;
const prfQ = lq.createLegacyUnspentProofCopiesQuery;
const emit = (
  tag: string,
  summary: string,
  o: S,
  payload: unknown,
  prf?: S,
) => {
  diag(`migration.lane.${tag}`, { summary, owners: o.length });
  const links = { owner: [...o], ...(prf?.length ? { proof: [...prf] } : {}) };
  emitInspector({ channel: "evolu.migration", tag, summary, links, payload });
};
const fail =
  (summary: string, warn?: string, tag = "evolu.laneMigrationFailed") =>
  (e: unknown) => {
    if (warn) console.warn(warn, e);
    const error = getUnknownErrorMessage(e, "unknown");
    reportAppLog({ tag, summary, payload: { error } });
  };
const pr = <A>(x: Promise<A>) => Effect.promise(() => x);
const readSnap = (e: LinkyEvolu): Promise<lm.LegacyLaneSnapshot> => {
  const qs = {
    contacts: pr(load(e, lq.contactsAllQuery)),
    messages: pr(load(e, lq.nostrMessagesAllQuery)),
    reactions: pr(load(e, lq.nostrReactionsAllQuery)),
    tokens: pr(load(e, lq.cashuTokensAllQuery)),
    proofs: pr(load(e, lq.cashuProofsAllQuery)),
    operations: pr(load(e, lq.cashuOperationsAllQuery)),
    transactions: pr(load(e, lq.transactionsAllQuery)),
    identities: pr(load(e, lq.nostrIdentitiesAllQuery)),
    ownerMeta: pr(load(e, lq.ownerMetaAllQuery)),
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
      await load(ev, lq.ownerMetaAllQuery),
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
    const sc: Record<string, Record<string, Cnt>> = {};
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
export const MIGRATING_SCREEN_MAX_MS = 15_000;
export const useLaneToShardMigration = (p: LaneMigrationPlatform) => {
  const store = useLinkyStore();
  const op = useOpenedEvolu();
  const reg = useRegistry();
  const [mig, setMig] = useState(
    () => op.memoryOnly || !lm.isLaneMigrationDoneLocally(p.kv),
  );
  useEffect(() => {
    if (!mig) return;
    const summary = `Migrating screen gave way after ${MIGRATING_SCREEN_MAX_MS / 1000} s; the lanes are ingested once an Evolu relay answers`;
    const payload = { waitedMs: MIGRATING_SCREEN_MAX_MS };
    const t = setTimeout(() => {
      reportAppLog({
        tag: "evolu.laneMigrationScreenReleased",
        summary,
        payload,
      });
      setMig(false);
    }, MIGRATING_SCREEN_MAX_MS);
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
