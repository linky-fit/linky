import { HttpResponseError, MintOperationError } from "@cashu/cashu-ts";
import { Context, Effect, Layer, Schema } from "effect";
import { MintRejected, MintUnreachable } from "../domain/errors";
import type { CounterLockTimeout } from "../domain/errors";
import { KeysetId, NonNegativeAmount } from "../domain/primitives";
import type { MintUrl, ProofId } from "../domain/primitives";
import { Inspector } from "../inspector/Inspector";
import {
  advanceCounterTo,
  COUNTER_LOCK_KEY_PREFIX,
  DETERMINISTIC_COUNTER_KEY_PREFIX,
  readCounter,
  withCounterLock,
} from "../internal/counters";
import type { CounterScope } from "../internal/counters";
import { inspectOperation, inspectOperationWith } from "../internal/operations";
import {
  domainToNewProofs,
  insertProofs,
  knownSecretsOf,
  totalAmount,
} from "../internal/proofs";
import { checkProofStates } from "../internal/proofStates";
import { collectKnownMints } from "../mint/internal/knownMints";
import {
  classifyMintError,
  WalletInstances,
} from "../mint/internal/WalletInstances";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import { KeyValueStore } from "../ports/KeyValueStore";
import { OperationStore } from "../ports/OperationStore";
import { ProofStore } from "../ports/ProofStore";
import { toDomainProofs } from "../token/internal/cashuProofs";
import { RestoreReport, SkippedKeyset } from "./domain";
import type { RestoreDraft, RestoreProgress } from "./domain";
import {
  advanceRestoreCursor,
  readRestoreCursor,
  readSeenKeysets,
  rememberKeysets,
  RESTORE_CURSOR_KEY_PREFIX,
} from "./internal/restoreState";
import {
  RESTORE_BATCH_SIZE,
  RESTORE_GAP_LIMIT,
  scanKeyset,
} from "./internal/scan";
import { LOST_SWAP_KEY_PREFIX } from "../internal/lostSwap";
import { KEPT_RECEIVE_KEY_PREFIX } from "../receive/internal/keptReceive";
import { sat } from "../internal/units";
import { LOCKED_SEND_KEY_PREFIX } from "../send/internal/lockedSend";
import { reclaimProofs } from "../token/internal/reclaim";

const isKeysetId = Schema.is(KeysetId);

/** Every key describing a position or payment of the current seed's wallet. */
const SEED_BOUND_KEY_PREFIXES = [
  DETERMINISTIC_COUNTER_KEY_PREFIX,
  COUNTER_LOCK_KEY_PREFIX,
  RESTORE_CURSOR_KEY_PREFIX,
  LOST_SWAP_KEY_PREFIX,
  KEPT_RECEIVE_KEY_PREFIX,
  LOCKED_SEND_KEY_PREFIX,
];

const finitePosition = (value: number | undefined): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

interface Restored {
  readonly proofIds: ReadonlyArray<ProofId>;
  readonly amount: number;
}

const NOTHING_RESTORED: Restored = { proofIds: [], amount: 0 };

const mergeRestored = (left: Restored, right: Restored): Restored => ({
  proofIds: [...left.proofIds, ...right.proofIds],
  amount: left.amount + right.amount,
});

/**
 * An HTTP error without a NUT code (429, a proxy's 403) says nothing about the
 * keyset, so it must not get the keyset skipped.
 */
const classifyRestoreError = (mint: MintUrl, error: unknown) =>
  error instanceof HttpResponseError && !(error instanceof MintOperationError)
    ? new MintUnreachable({ mint, detail: error.message })
    : classifyMintError(mint, error);

/**
 * NUT-09 recovery of deterministic proofs from the seed. Per mint, unit, and
 * keyset: scan a bounded window behind the persisted cursor/counter high
 * water (falling back to a full scan from zero when the window finds
 * nothing), keep only unspent proofs whose secrets are not already stored,
 * persist them as `available`, and advance both the restore cursor and the
 * deterministic counter past the last signature found. Unreachable mints
 * and unusable keysets are reported, not failed on.
 */
export class Restore extends Context.Service<Restore>()("linkshu/Restore", {
  make: Effect.gen(function* () {
    const kv = yield* KeyValueStore;
    const proofStore = yield* ProofStore;
    const operationStore = yield* OperationStore;
    const instances = yield* WalletInstances;
    const inspector = yield* Inspector.orNoop;
    const ctx = { proofStore, inspector };

    const batchRestoreAt = (
      wallet: LoadedWallet,
      mint: MintUrl,
      keysetId: KeysetId,
      start: number,
    ) =>
      Effect.tryPromise({
        try: () =>
          wallet.batchRestore(
            RESTORE_GAP_LIMIT,
            RESTORE_BATCH_SIZE,
            start,
            keysetId,
          ),
        catch: (error) => classifyRestoreError(mint, error),
      }).pipe(
        Effect.flatMap((batch) => {
          const proofs = toDomainProofs(batch.proofs);
          // cashu-ts takes a proof's id from the mint's answer, not the request.
          return proofs === null ||
            proofs.some((proof) => proof.id !== keysetId)
            ? new MintRejected({
                mint,
                code: null,
                detail:
                  "mint returned malformed or foreign proofs from restore",
              })
            : Effect.succeed({
                proofs,
                lastCounterWithSignature: finitePosition(
                  batch.lastCounterWithSignature,
                ),
              });
        }),
      );

    /** Keysets the mint lists now, plus every one it has ever shown us. */
    const keysetsToScan = (
      wallet: LoadedWallet,
      mint: MintUrl,
    ): Effect.Effect<ReadonlyArray<KeysetId>> =>
      Effect.gen(function* () {
        const live = wallet.keyChain
          .getKeysets()
          .filter((keyset) => keyset.toMintKeyset().unit === sat)
          .flatMap((keyset) => (isKeysetId(keyset.id) ? [keyset.id] : []));
        yield* rememberKeysets(kv, mint, sat, live);
        const seen = yield* readSeenKeysets(kv, mint, sat);
        return [...new Set([...live, ...seen])];
      });

    /**
     * One keyset's tree, under the counter lock: nothing else may derive from
     * it while restore decides where the tree ends.
     */
    const restoreKeyset = (
      wallet: LoadedWallet,
      mint: MintUrl,
      keysetId: KeysetId,
    ): Effect.Effect<
      Restored,
      MintRejected | MintUnreachable | CounterLockTimeout
    > => {
      const scope: CounterScope = { mint, unit: sat, keysetId };
      return withCounterLock(
        kv,
        scope,
      )(
        Effect.gen(function* () {
          const scan = yield* scanKeyset({
            restoreFrom: (start) =>
              batchRestoreAt(wallet, mint, keysetId, start),
            // The keyset did answer, so a failed state check is worth a retry.
            proofStates: (proofs) =>
              checkProofStates(wallet, mint, proofs).pipe(
                Effect.mapError(
                  ({ detail }) => new MintUnreachable({ mint, detail }),
                ),
              ),
            // Read inside the lock: a restore that just released it may have
            // stored proofs this one must not import again. Any state
            // counts — a spent proof restored again would be balance the
            // mint will not honor.
            knownSecrets: (proofs) => knownSecretsOf(proofStore, proofs),
            cursor: yield* readRestoreCursor(kv, scope),
            counter: yield* readCounter(kv, scope),
          });

          // Proofs are stored before the cursor moves past them, so a crash
          // here costs a rescan, never the funds.
          const inserted = yield* insertProofs(
            ctx,
            domainToNewProofs(scan.proofs, mint, sat, "available", null),
            "restore",
          );
          if (scan.nextCursor !== null) {
            yield* advanceRestoreCursor(kv, scope, scan.nextCursor);
            yield* advanceCounterTo(
              kv,
              inspector,
              scope,
              scan.nextCursor,
              "restore",
            );
          }
          return {
            proofIds: inserted.map((proof) => proof.id),
            amount: totalAmount(scan.proofs),
          };
        }),
      );
    };

    const prepareMint = (mint: MintUrl) =>
      Effect.gen(function* () {
        const wallet = yield* instances.get(mint, sat);
        const keysetIds = yield* keysetsToScan(wallet, mint);
        return { mint, wallet, keysetIds };
      }).pipe(Effect.catch(() => Effect.succeed(null)));

    const restoreWithProofIds = (
      draft: RestoreDraft,
      onProgress?: (progress: RestoreProgress) => void,
    ) =>
      Effect.gen(function* () {
        const mints = [
          ...new Set(
            draft.mints ??
              (yield* collectKnownMints(kv, proofStore, operationStore)),
          ),
        ];
        const scannedMints: MintUrl[] = [];
        const unavailableMints: MintUrl[] = [];
        const skippedKeysets: SkippedKeyset[] = [];
        let restored = NOTHING_RESTORED;
        let progress: RestoreProgress = {
          phase: "preparing",
          completedKeysets: 0,
          totalKeysets: 0,
          totalMints: mints.length,
        };
        onProgress?.(progress);
        const plans = yield* Effect.forEach(mints, (mint) =>
          Effect.map(prepareMint(mint), (plan) => {
            if (plan === null) unavailableMints.push(mint);
            return plan;
          }),
        );
        progress = {
          ...progress,
          phase: "scanning",
          totalKeysets: plans.reduce(
            (total, plan) => total + (plan?.keysetIds.length ?? 0),
            0,
          ),
        };
        onProgress?.(progress);

        for (const plan of plans) {
          if (plan === null) continue;
          let complete = true;
          for (const keysetId of plan.keysetIds) {
            const scanned = yield* restoreKeyset(
              plan.wallet,
              plan.mint,
              keysetId,
            ).pipe(
              Effect.catchTag("MintRejected", ({ detail }) =>
                Effect.sync(() => {
                  skippedKeysets.push(
                    new SkippedKeyset({ mint: plan.mint, keysetId, detail }),
                  );
                  return NOTHING_RESTORED;
                }),
              ),
              Effect.catch(() =>
                Effect.sync(() => {
                  complete = false;
                  return NOTHING_RESTORED;
                }),
              ),
            );
            restored = mergeRestored(restored, scanned);
            progress = {
              ...progress,
              completedKeysets: progress.completedKeysets + 1,
            };
            onProgress?.(progress);
          }
          if (complete) scannedMints.push(plan.mint);
          else unavailableMints.push(plan.mint);
        }

        return {
          proofIds: restored.proofIds,
          progress,
          report: new RestoreReport({
            restoredAmount: NonNegativeAmount.make(restored.amount),
            restoredProofs: restored.proofIds.length,
            scannedMints,
            unavailableMints,
            skippedKeysets,
          }),
        };
      }).pipe(
        inspectOperationWith(
          inspector,
          "restore.restore",
          {
            mints: draft.mints ?? null,
          },
          (result) => result.report,
        ),
      );

    const restore = (
      draft: RestoreDraft,
      onProgress?: (progress: RestoreProgress) => void,
    ): Effect.Effect<RestoreReport> =>
      Effect.map(
        restoreWithProofIds(draft, onProgress),
        (result) => result.report,
      );

    const restoreAndReclaim = (
      draft: RestoreDraft,
      onProgress?: (progress: RestoreProgress) => void,
    ) =>
      Effect.gen(function* () {
        const { report, proofIds, progress } = yield* restoreWithProofIds(
          draft,
          onProgress,
        );
        onProgress?.({ ...progress, phase: "refreshing" });
        const reclaim = yield* reclaimProofs(
          { kv, proofStore, operationStore, instances, inspector },
          proofIds,
        );
        return { restore: report, reclaim };
      });

    /**
     * Remove every counter, cursor, and lease keyed to the current seed's
     * derivation tree. Mandatory after replacing the seed: the old values
     * describe positions the new seed cannot reproduce.
     */
    const wipeSeedBoundState: Effect.Effect<void> = Effect.forEach(
      SEED_BOUND_KEY_PREFIXES,
      (prefix) =>
        Effect.flatMap(kv.listKeys(prefix), (keys) =>
          Effect.forEach(keys, (key) => kv.remove(key), { discard: true }),
        ),
      { discard: true },
    ).pipe(inspectOperation(inspector, "restore.wipeSeedBoundState", {}));

    return { restore, restoreAndReclaim, wipeSeedBoundState } as const;
  }),
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(WalletInstances.layer),
  );
}
