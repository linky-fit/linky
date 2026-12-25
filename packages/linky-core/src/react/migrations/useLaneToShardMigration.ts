/**
 * Copies the legacy per-scope owner lanes into the linksync shards on the first
 * launch after the update and, for the grace period (180 days from release
 * 26.9.18), re-copies rows an older app version wrote to a lane; a returning
 * device checks the lanes at most once per `LANE_CHECK_INTERVAL_MS`, so the
 * mirroring below waits for that check too. It is the only code allowed to read the
 * legacy tables (`cashuToken`, `nostrMessage`, `nostrReaction`, `ownerMeta`,
 * the legacy chat columns on `contact`) and the only code that writes back to a
 * lane: it mirrors terminal `cashuProof.state = spent` to existing legacy proof
 * rows so older clients stop counting spent funds. Never copy new proofs or
 * spendable states back. Remove with the lane migration (see the removal gate
 * in linky-core/src/react/migrations/AGENTS.md).
 */
import {
  linkshuServices,
  Tokens,
  type Bip39Seed,
  type KeyValueStore,
  type LegacyTokenRow,
} from "@linky-fit/linkshu";
import {
  makeSettingsRepository,
  makeWalletRepository,
  NonEmptyString100,
  type CashuProofId,
  type LinkyStore,
  type Owner,
  type OwnerId,
} from "@linky-fit/linksync";
import type { ReadonlyStore } from "@evolu/common";
import type { SyncRoute, SyncState } from "@evolu/common/local-first";
import {
  isAwaitingFirstHydration,
  type LinkyEvolu,
} from "@linky-fit/linksync/evolu";
import { RegistryContext } from "@linky-fit/linkstr-react";
import { Effect, type Layer, ManagedRuntime } from "effect";
import { AtomRegistry } from "effect/reactivity";
import React from "react";
import { diag, msSince } from "../../diagnostics/diagnosticsLog";
import { nameQuery } from "../../diagnostics/evoluDiagnostics";
import { reportAppLog } from "../../inspector/appLog";
import { getInspectorEmissionEnabled } from "../../inspector/inspector";
import { reportInspectorRows } from "../../inspector/inspector";
import {
  cashuOperationsAllQuery,
  cashuProofsAllQuery,
  cashuTokensAllQuery,
  contactsAllQuery,
  createLegacyChangeCountQuery,
  createLegacyUnspentProofCopiesQuery,
  loadLegacyRows,
  nostrIdentitiesAllQuery,
  nostrMessagesAllQuery,
  nostrReactionsAllQuery,
  ownerMetaAllQuery,
  transactionsAllQuery,
} from "../../lib/legacyLaneQueries";
import type { KeyValuePort } from "../../platform/ports";
import { useOpenedEvolu } from "../settings/evolu";
import { useLinkyStore } from "../useLinksync";
import { linkshuSeedAtom } from "../../state/linkshu/runtime";
import { getUnknownErrorMessage } from "../../utils/unknown";
import { legacyProofsToMarkSpent } from "../../lib/legacySpentProofs";
import {
  deriveLegacyLaneOwners,
  isLaneCheckDue,
  isLaneGracePeriodActive,
  isLaneMigrationDoneLocally,
  laneIngestKey,
  markLaneMigrationDoneLocally,
  markLanesChecked,
  markLanesIngested,
  readIngestedLanesKey,
  readLegacyLaneIndexes,
  runLaneToShardMigration,
  type LaneMigrationReport,
  type LegacyLaneSnapshot,
} from "../../lib/laneToShardMigration";

/** What the migration reads and writes on the device. */
export interface LaneMigrationPlatform {
  /** Device-local storage, holding the done flag and the last ingest's key. */
  readonly kv: KeyValuePort;
  /** linkshu's device-local store, which the legacy token ingest runs over. */
  readonly keyValueStore: Layer.Layer<KeyValueStore>;
  /** The recovery seed as stored on this device; null when there is none. */
  readonly readSlip39Seed: () => Promise<string | null>;
}

const INSPECTOR_CHANNEL = "evolu.migration";

const emit = (
  tag: string,
  summary: string,
  owners: ReadonlyArray<string>,
  payload: unknown,
  proofIds: ReadonlyArray<string> = [],
): void => {
  diag(`migration.lane.${tag}`, { summary, owners: owners.length });
  if (!getInspectorEmissionEnabled()) return;
  reportInspectorRows([
    {
      at: Date.now(),
      channel: INSPECTOR_CHANNEL,
      tag,
      summary,
      links: {
        owner: [...owners],
        ...(proofIds.length ? { proof: [...proofIds] } : {}),
      },
      payload,
    },
  ]);
};

const readLegacyLaneSnapshot = async (
  evolu: LinkyEvolu,
): Promise<LegacyLaneSnapshot> => {
  const [
    contacts,
    messages,
    reactions,
    tokens,
    proofs,
    operations,
    transactions,
    identities,
    ownerMeta,
  ] = await Promise.all([
    loadLegacyRows(evolu, contactsAllQuery),
    loadLegacyRows(evolu, nostrMessagesAllQuery),
    loadLegacyRows(evolu, nostrReactionsAllQuery),
    loadLegacyRows(evolu, cashuTokensAllQuery),
    loadLegacyRows(evolu, cashuProofsAllQuery),
    loadLegacyRows(evolu, cashuOperationsAllQuery),
    loadLegacyRows(evolu, transactionsAllQuery),
    loadLegacyRows(evolu, nostrIdentitiesAllQuery),
    loadLegacyRows(evolu, ownerMetaAllQuery),
  ]);
  return {
    contacts,
    messages,
    reactions,
    tokens,
    proofs,
    operations,
    transactions,
    identities,
    ownerMeta,
  };
};

/** linkshu's legacy token ingest over the shard wallet; the runtime lives only for the call. */
const ingestLegacyTokensThroughShards = async (
  store: LinkyStore,
  keyValueStore: Layer.Layer<KeyValueStore>,
  resolveSeed: () => Promise<Bip39Seed>,
  rows: ReadonlyArray<LegacyTokenRow>,
): Promise<void> => {
  const wallet = makeWalletRepository(store);
  const runtime = ManagedRuntime.make(
    linkshuServices({
      bip39Seed: await resolveSeed(),
      keyValueStore,
      proofStore: wallet.proofStore,
      operationStore: wallet.operationStore,
    }),
  );
  try {
    await runtime.runPromise(
      Effect.flatMap(Tokens, (tokens) => tokens.ingestLegacyRows(rows)),
    );
  } finally {
    await runtime.dispose();
  }
};

/** The lanes' change count and the ingest key it makes for this device's lanes. */
interface LaneChanges {
  readonly key: string;
  readonly changes: number;
}

interface LaneIngest extends LaneMigrationReport {
  readonly changes: number;
  /** The account's record before this ingest; `null` when none was read or none exists. */
  readonly recordedChanges: number | null;
}

const countsByScope = (report: LaneMigrationReport) => {
  const scopes = new Map<
    string,
    Record<string, { ingested: number; skipped: number }>
  >();
  for (const { scope, table, ingested, skipped } of report.counts) {
    const tables = scopes.get(scope) ?? {};
    tables[table] = { ingested, skipped };
    scopes.set(scope, tables);
  }
  return scopes;
};

const waitForStoreHydration = async (store: LinkyStore): Promise<void> => {
  if (await Effect.runPromise(store.hydrated)) return;
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      stop();
      resolve();
    };
    const stop = store.subscribeHydration(finish);
    void Effect.runPromise(store.hydrated).then((done) => {
      if (done) finish();
    });
  });
};

/**
 * Resolves once, for every owner, a round requested now converged with every
 * relay it syncs through without skipping a change, so each of them holds the
 * owner's local history. Never resolves while a relay is unreachable or
 * refuses the owner.
 */
const whenOnEveryRelay = (
  evolu: LinkyEvolu,
  syncState: ReadonlyStore<SyncState | null>,
  ownerIds: ReadonlyArray<OwnerId>,
): Promise<void> => {
  const requestedAt = Date.now();
  for (const ownerId of ownerIds) evolu.requestSync(ownerId);
  const completed = (route: SyncRoute): boolean =>
    route.type === "Complete" && route.completeAt > requestedAt;
  const onRelay = (ownerId: OwnerId): boolean => {
    const tenant = syncState
      .get()
      ?.tenants.find((tenant) => tenant.name === evolu.name);
    return (
      tenant?.type === "Active" &&
      tenant.owners.some(
        (owner) =>
          owner.ownerId === ownerId &&
          owner.type === "Writable" &&
          owner.routes.length > 0 &&
          owner.routes.every(completed),
      )
    );
  };
  return new Promise((resolve) => {
    let stop = (): void => {};
    const check = () => {
      if (!ownerIds.every(onRelay)) return;
      stop();
      resolve();
    };
    stop = syncState.subscribe(check);
    check();
  });
};

const bootLaneMigration = async (
  { keyValueStore, kv, readSlip39Seed }: LaneMigrationPlatform,
  evolu: LinkyEvolu,
  syncLane: (owner: Owner) => void,
  onEveryRelay: (ownerIds: ReadonlyArray<OwnerId>) => Promise<void>,
  store: LinkyStore,
  resolveSeed: () => Promise<Bip39Seed>,
  memoryOnly: boolean,
): Promise<void> => {
  const firstRun = memoryOnly || !isLaneMigrationDoneLocally(kv);
  const bootedAt = performance.now();
  diag("migration.lane.boot", {
    firstRun,
    gracePeriodActive: isLaneGracePeriodActive(Date.now()),
    checkDue: isLaneCheckDue(kv, Date.now()),
  });
  if (!firstRun) {
    if (!isLaneGracePeriodActive(Date.now())) return;
    if (!isLaneCheckDue(kv, Date.now())) return;
    // Returning devices already migrated once; keep grace-period lane sync off startup hydration.
    await waitForStoreHydration(store);
    diag("migration.lane.hydrated", { ms: msSince(bootedAt) });
  }
  const startedAtMs = Date.now();
  const gracePeriodActive = isLaneGracePeriodActive(startedAtMs);
  if (!firstRun && !gracePeriodActive) return;
  const seed = (await readSlip39Seed())?.trim() ?? "";
  const ownerMeta = await loadLegacyRows(evolu, ownerMetaAllQuery);
  const laneOwners: ReadonlyArray<Owner> = seed
    ? await deriveLegacyLaneOwners(
        seed,
        readLegacyLaneIndexes(ownerMeta, store.appOwner.id),
      )
    : [];
  const legacyOwners = new Map<OwnerId, Owner>(
    [store.appOwner, ...laneOwners].map((owner) => [owner.id, owner]),
  );
  const legacyOwnerIds = [...legacyOwners.keys()];
  diag("migration.lane.ownersDerived", {
    laneOwners: laneOwners.map((owner) => owner.id),
    ms: msSince(bootedAt),
  });

  // Legacy rows remain inputs; only terminal proof states are mirrored back.
  // After the grace period a first run ingests only the lanes held locally.
  if (gracePeriodActive && firstRun)
    for (const owner of laneOwners) syncLane(owner);

  emit(
    firstRun ? "LaneMigrationStarted" : "LaneGracePeriodReingestStarted",
    firstRun
      ? `Migrating ${laneOwners.length} owner lanes into shards`
      : `Re-ingesting ${laneOwners.length} owner lanes into shards`,
    legacyOwnerIds,
    {
      firstRun,
      seedLogin: seed !== "",
      laneOwners: laneOwners.length,
      gracePeriodActive,
    },
  );

  const readLaneChanges = async (): Promise<LaneChanges> => {
    const [count] = await evolu.loadQuery(
      createLegacyChangeCountQuery(legacyOwnerIds),
      { cache: false },
    );
    const changes = count?.changes ?? 0;
    return { key: laneIngestKey(legacyOwnerIds, changes), changes };
  };
  const settings = makeSettingsRepository(store);
  // The account's record lives in the app owner, so it is read only once that synced.
  const readRecordedChanges = async (): Promise<number | null> => {
    await waitForStoreHydration(store);
    return Effect.runPromise(settings.get("legacyLaneChanges"));
  };
  const isAboveRecord = async (changes: number): Promise<boolean> =>
    changes > ((await readRecordedChanges()) ?? 0);
  // A restore trusting the record skips these scopes, so their shards must reach the relays
  // first, and so must the lanes, or another device could never hold as many changes.
  const recordChanges = async (changes: number): Promise<void> => {
    if (changes === 0 || !(await isAboveRecord(changes))) return;
    const shards = await Effect.runPromise(
      Effect.all([
        store.visibleShards("messages"),
        store.visibleShards("transactions"),
      ]),
    );
    await onEveryRelay([
      ...shards.flat().map((shard) => shard.owner.id),
      ...legacyOwnerIds,
    ]);
    if (await isAboveRecord(changes))
      await Effect.runPromise(settings.set("legacyLaneChanges", changes));
  };
  const publishRecord = (changes: number): void => {
    recordChanges(changes).catch((error: unknown) => {
      reportAppLog({
        tag: "evolu.laneMigrationFailed",
        summary: "Could not record the ingested legacy lanes for the account",
        payload: { error: getUnknownErrorMessage(error, "unknown") },
      });
    });
  };
  let sessionIngestedKey: string | null = memoryOnly
    ? null
    : readIngestedLanesKey(kv);
  const ingestLanes = async ({
    key,
    changes,
  }: LaneChanges): Promise<LaneIngest | null> => {
    const recorded = changes > 0 ? await readRecordedChanges() : null;
    if (await Effect.runPromise(settings.get("linkyAccountDeleted")))
      return null;
    const report = await runLaneToShardMigration({
      store,
      snapshot: await readLegacyLaneSnapshot(evolu),
      legacyOwnerIds: new Set(legacyOwnerIds),
      ingestLegacyTokens: (rows) =>
        ingestLegacyTokensThroughShards(
          store,
          keyValueStore,
          resolveSeed,
          rows,
        ),
      alreadyIngested: recorded !== null && changes <= recorded,
    });
    sessionIngestedKey = key;
    if (!memoryOnly) markLanesIngested(kv, key);
    publishRecord(changes);
    return { counts: report.counts, changes, recordedChanges: recorded };
  };

  const bootChanges = await readLaneChanges();
  const bootIngest = firstRun || bootChanges.key !== sessionIngestedKey;
  diag("migration.lane.ingestKeyRead", {
    ingest: bootIngest,
    ms: msSince(bootedAt),
  });
  // The ingest and the screen above it wait for the whole restore, so pacing it gains nothing.
  if (
    bootChanges.changes > 0 &&
    (memoryOnly || isAwaitingFirstHydration(kv, store.appOwner.id))
  )
    await Effect.runPromise(store.prepareFullSync());
  const report = bootIngest ? await ingestLanes(bootChanges) : null;
  if (bootIngest && !report) return;
  if (report !== null)
    diag("migration.lane.ingested", { ms: msSince(bootedAt) });
  // This device ingested these lanes before, possibly on a release that kept no account record.
  else if (bootChanges.changes > 0) publishRecord(bootChanges.changes);
  if (!memoryOnly) markLaneMigrationDoneLocally(kv);

  const markProofSpent = (id: CashuProofId, owner: Owner): Promise<void> =>
    new Promise((resolve, reject) => {
      evolu.update(
        "cashuProof",
        { id, state: NonEmptyString100.orThrow("spent") },
        {
          owner,
          onSuccess: () => resolve(),
          onError: (error) => reject(error),
        },
      );
    });

  let mirroring = false;
  let dirty = false;
  const mirrorSpentProofs = async (): Promise<void> => {
    dirty = true;
    if (mirroring) return;
    mirroring = true;
    try {
      while (dirty && isLaneGracePeriodActive(Date.now())) {
        dirty = false;
        const passStartedAt = performance.now();
        const copies = await evolu.loadQuery(
          createLegacyUnspentProofCopiesQuery(legacyOwnerIds),
          { cache: false },
        );
        const changed = legacyProofsToMarkSpent(
          copies,
          copies,
          new Set(legacyOwnerIds),
        );
        const updates: Array<Promise<void>> = [];
        for (const proof of changed) {
          const owner = legacyOwners.get(proof.ownerId);
          if (owner === undefined) continue;
          updates.push(markProofSpent(proof.id, owner));
        }
        if (updates.length > 0) await Promise.all(updates);
        diag("migration.lane.mirrorPass", {
          copies: copies.length,
          marked: changed.length,
          ms: msSince(passStartedAt),
        });
        if (changed.length > 0)
          emit(
            "LaneSpentProofsMirrored",
            `Marked ${changed.length} legacy proofs spent`,
            [...new Set(changed.map((proof) => proof.ownerId))],
            { proofIds: changed.map((proof) => proof.id) },
            changed.map((proof) => proof.id),
          );
      }
    } catch (error: unknown) {
      console.warn("[linky] legacy spent proof sync failed", error);
      reportAppLog({
        tag: "evolu.legacySpentProofSyncFailed",
        summary: "Could not mark legacy wallet proofs spent",
        payload: { error: getUnknownErrorMessage(error, "unknown") },
      });
    } finally {
      mirroring = false;
    }
  };

  let indexesKey = JSON.stringify(
    readLegacyLaneIndexes(ownerMeta, store.appOwner.id),
  );
  let reingesting = false;
  let pending = false;
  const reingestLateRows = async (): Promise<void> => {
    pending = true;
    if (reingesting) return;
    reingesting = true;
    try {
      while (pending) {
        pending = false;
        if (!isLaneGracePeriodActive(Date.now())) return;
        const indexes = readLegacyLaneIndexes(
          await loadLegacyRows(evolu, ownerMetaAllQuery),
          store.appOwner.id,
        );
        const nextIndexesKey = JSON.stringify(indexes);
        if (seed && nextIndexesKey !== indexesKey) {
          for (const owner of await deriveLegacyLaneOwners(seed, indexes)) {
            if (legacyOwners.has(owner.id)) continue;
            legacyOwners.set(owner.id, owner);
            legacyOwnerIds.push(owner.id);
            syncLane(owner);
          }
          indexesKey = nextIndexesKey;
          watchLanes();
        }
        const lanes = await readLaneChanges();
        diag("migration.lane.reingestCheck", {
          changed: lanes.key !== sessionIngestedKey,
        });
        if (lanes.key === sessionIngestedKey) continue;
        const ingested = await ingestLanes(lanes);
        if (!ingested) return;
        await mirrorSpentProofs();
        emit(
          "LaneGracePeriodReingested",
          "Re-ingested legacy rows received after boot",
          legacyOwnerIds,
          ingested,
        );
      }
    } catch (error: unknown) {
      console.warn("[linky] late lane migration failed", error);
      reportAppLog({
        tag: "evolu.laneMigrationFailed",
        summary: "Could not ingest late legacy rows",
        payload: { error: getUnknownErrorMessage(error, "unknown") },
      });
    } finally {
      reingesting = false;
    }
  };

  // Narrow queries: Evolu re-runs every subscribed query on every write.
  let unwatchLanes = (): void => {};
  const watchLanes = (): void => {
    unwatchLanes();
    const stops = [
      evolu.subscribeQuery(
        nameQuery(
          createLegacyChangeCountQuery(legacyOwnerIds),
          "legacyLane:changeCount",
        ),
      )(() => void reingestLateRows()),
      evolu.subscribeQuery(
        nameQuery(
          createLegacyUnspentProofCopiesQuery(legacyOwnerIds),
          "legacyLane:unspentProofCopies",
        ),
      )(() => void mirrorSpentProofs()),
    ];
    unwatchLanes = () => {
      for (const stop of stops) stop();
    };
  };
  if (gracePeriodActive) {
    watchLanes();
    if (!firstRun) for (const owner of laneOwners) syncLane(owner);
    await mirrorSpentProofs();
    // On a first run, ownerMeta may have synced before watchLanes attached.
    if (firstRun) void reingestLateRows();
    else markLanesChecked(kv, Date.now());
  }

  const shardOwnerIds = (await Effect.runPromise(store.syncOwners())).map(
    (owner) => owner.id,
  );
  const durationMs = Date.now() - startedAtMs;
  if (report === null) {
    emit(
      "LaneGracePeriodUnchanged",
      `Owner lanes unchanged since the last ingest; checked in ${durationMs} ms`,
      [...legacyOwnerIds, ...shardOwnerIds],
      { durationMs },
    );
    return;
  }
  if (firstRun) {
    for (const [scope, tables] of countsByScope(report)) {
      const ingested = Object.values(tables).reduce(
        (total, count) => total + count.ingested,
        0,
      );
      emit(
        "LaneMigrationScopeIngested",
        `Migrated ${ingested} ${scope} rows into the active shard`,
        [...legacyOwnerIds, ...shardOwnerIds],
        { scope, tables },
      );
    }
  }
  emit(
    firstRun ? "LaneMigrationDone" : "LaneGracePeriodReingested",
    firstRun
      ? `Owner lanes migrated in ${durationMs} ms`
      : `Owner lanes re-ingested in ${durationMs} ms`,
    [...legacyOwnerIds, ...shardOwnerIds],
    {
      firstRun,
      durationMs,
      gracePeriodActive,
      ...report,
    },
  );
};

// One run per page load, shared by every mount (StrictMode mounts twice).
let bootRun: Promise<void> | null = null;

/** How long the migrating screen may wait for an Evolu relay before the shell takes over. */
export const MIGRATING_SCREEN_MAX_MS = 15_000;

/**
 * Runs the lane-to-shard migration and says whether the "migrating data"
 * screen is up: on a device's first run, until the ingest (which waits for
 * hydration) finishes or `MIGRATING_SCREEN_MAX_MS` passes. A failure logs and
 * leaves the done flag unset, so the next boot retries.
 */
export const useLaneToShardMigration = (
  platform: LaneMigrationPlatform,
): boolean => {
  // Suspends until Evolu has opened, the way the shell's own queries do, so a
  // database that never answers still reaches the boot watchdog instead of
  // committing a screen that cannot progress.
  const store = useLinkyStore();
  const { evolu, hasEvoluRelay, memoryOnly, run } = useOpenedEvolu();
  const registry = React.useContext(RegistryContext);
  const [migrating, setMigrating] = React.useState(
    () => memoryOnly || !isLaneMigrationDoneLocally(platform.kv),
  );
  React.useEffect(() => {
    if (!migrating) return;
    const timer = setTimeout(() => {
      reportAppLog({
        tag: "evolu.laneMigrationScreenReleased",
        summary: `Migrating screen gave way after ${MIGRATING_SCREEN_MAX_MS / 1000} s; the lanes are ingested once an Evolu relay answers`,
        payload: { waitedMs: MIGRATING_SCREEN_MAX_MS },
      });
      setMigrating(false);
    }, MIGRATING_SCREEN_MAX_MS);
    return () => clearTimeout(timer);
  }, [migrating]);

  React.useEffect(() => {
    let cancelled = false;
    // The wallet's own seed, so an nsec-only login never generates a second cashu mnemonic.
    const resolveSeed = () =>
      Effect.runPromise(AtomRegistry.getResult(registry, linkshuSeedAtom));
    // Evolu syncs nothing without a relay, and refuses an owner then.
    const syncLane = (owner: Owner) => {
      if (hasEvoluRelay) evolu.useOwner(owner);
    };
    const onEveryRelay = (ownerIds: ReadonlyArray<OwnerId>) =>
      whenOnEveryRelay(evolu, run.deps.syncState, ownerIds);
    bootRun ??= bootLaneMigration(
      platform,
      evolu,
      syncLane,
      onEveryRelay,
      store,
      resolveSeed,
      memoryOnly,
    ).catch((error: unknown) => {
      console.warn("[linky] lane migration failed", error);
      reportAppLog({
        tag: "evolu.laneMigrationFailed",
        summary: "Owner lane migration failed; retrying on the next launch",
        payload: { error: getUnknownErrorMessage(error, "unknown") },
      });
    });
    void bootRun.then(() => {
      if (!cancelled) setMigrating(false);
    });
    return () => {
      cancelled = true;
    };
  }, [evolu, hasEvoluRelay, memoryOnly, platform, registry, run, store]);

  return migrating;
};
