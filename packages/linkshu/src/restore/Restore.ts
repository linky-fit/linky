import { Context, Effect, Layer, Result, Schema as S } from "effect";
import * as D from "../domain";
import * as Core from "../internal/core";
import { LOST_SWAP_KEY_PREFIX } from "../internal/spend";
import * as Mints from "../mint/Mints";
import type { KeyValueStoreService } from "../ports";
import { toDomainProofs, type Proof } from "../token/codec";
import { reclaimProofs } from "../token/Tokens";

export class RestoreDraft extends S.Class<RestoreDraft>("RestoreDraft")({
  mints: S.optional(S.Array(D.MintUrl)),
}) {}
export class RestoreReport extends S.Class<RestoreReport>("RestoreReport")({
  restoredAmount: D.NonNegativeAmount,
  restoredProofs: S.Int,
  scannedMints: S.Array(D.MintUrl),
  unavailableMints: S.Array(D.MintUrl),
}) {}
export interface RestoreProgress {
  readonly phase: "preparing" | "scanning" | "refreshing";
  readonly completedKeysets: number;
  readonly totalKeysets: number;
  readonly totalMints: number;
}
export const RESTORE_CURSOR_KEY_PREFIX = "linkshu.restoreCursor.";
const SEEN_KEYSETS = "linkshu.seenKeysets.";
const decKsId = S.decodeUnknownOption(D.KeysetId);
const isKsId = S.is(D.KeysetId);
export const restoreCursorKey = (s: Core.CounterScope) =>
  RESTORE_CURSOR_KEY_PREFIX + Core.scopeSuffix(s);
export const advanceRestoreCursor = (
  kv: KeyValueStoreService,
  s: Core.CounterScope,
  target: number,
) =>
  Effect.gen(function* () {
    const cur = yield* Core.readStoredInteger(kv, restoreCursorKey(s), 0);
    const next = Math.max(cur, Math.floor(target));
    if (next > cur) yield* kv.set(restoreCursorKey(s), String(next));
    return next;
  });
const seenPrefix = (mint: D.MintUrl, unit: D.CurrencyUnit) =>
  `${SEEN_KEYSETS}${[mint, unit].map(encodeURIComponent).join(".")}.`;
export const seenKeysetKey = (
  mint: D.MintUrl,
  unit: D.CurrencyUnit,
  id: D.KeysetId,
) => seenPrefix(mint, unit) + encodeURIComponent(id);
export interface RestoreBatch {
  readonly proofs: ReadonlyArray<Proof>;
  readonly lastCounterWithSignature: number | null;
}
type MintFailure = D.MintUnreachable | D.MintRejected;
export interface KeysetScanInput {
  readonly restoreFrom: (
    start: number,
  ) => Effect.Effect<RestoreBatch, MintFailure>;
  readonly proofStates: (
    ps: ReadonlyArray<Proof>,
  ) => Effect.Effect<ReadonlyArray<Core.ProofStateEntry>, MintFailure>;
  readonly knownSecrets: (
    ps: ReadonlyArray<Proof>,
  ) => Effect.Effect<ReadonlySet<string>>;
  readonly cursor: number;
  readonly counter: number;
}
export type KeysetScan =
  | {
      readonly status: "ok";
      readonly nextCursor: number | null;
      readonly proofs: ReadonlyArray<Proof>;
    }
  | { readonly status: "unavailable" };
const nextCur = (...pos: ReadonlyArray<number | null>) => {
  const last = Math.max(-1, ...pos.map((p) => p ?? -1).filter(Number.isFinite));
  return last >= 0 ? last + 1 : null;
};
const spendableOf = (input: KeysetScanInput, ps: ReadonlyArray<Proof>) =>
  Effect.flatMap(input.knownSecrets(ps), (known) => {
    const fresh = ps.filter((p) => !known.has(p.secret));
    return fresh.length === 0
      ? Effect.succeed([])
      : input.proofStates(fresh).pipe(
          Effect.map((s) => Core.unspentProofs(fresh, s)),
          Effect.orElseSucceed(() => []),
        );
  });
export const scanKeyset = (input: KeysetScanInput): Effect.Effect<KeysetScan> =>
  Effect.gen(function* () {
    const start = Math.max(0, Math.max(input.cursor, input.counter) - 4000);
    const win = yield* input.restoreFrom(start);
    let nextCursor = nextCur(win.lastCounterWithSignature);
    let proofs = yield* spendableOf(input, win.proofs);
    if (proofs.length === 0 && start > 0) {
      const deep = yield* Effect.result(input.restoreFrom(0));
      if (Result.isSuccess(deep)) {
        nextCursor = nextCur(
          win.lastCounterWithSignature,
          deep.success.lastCounterWithSignature,
        );
        proofs = yield* spendableOf(input, deep.success.proofs);
      }
    }
    const scan: KeysetScan = { status: "ok", nextCursor, proofs };
    return scan;
  }).pipe(Effect.orElseSucceed((): KeysetScan => ({ status: "unavailable" })));
const SEED_PREFIXES = [
  Core.DETERMINISTIC_COUNTER_KEY_PREFIX,
  Core.COUNTER_LOCK_KEY_PREFIX,
  RESTORE_CURSOR_KEY_PREFIX,
  LOST_SWAP_KEY_PREFIX,
];
const makeRestore = Effect.gen(function* () {
  const ctx = yield* Mints.walletDeps;
  const { kv, proofStore, operationStore, instances, inspector } = ctx;
  const restoreKeyset = (
    w: Mints.LoadedWallet,
    mint: D.MintUrl,
    keysetId: D.KeysetId,
  ) => {
    const scope: Core.CounterScope = { mint, unit: Core.sat, keysetId };
    return Core.withCounterLock(
      kv,
      scope,
    )(
      Effect.gen(function* () {
        const scan = yield* scanKeyset({
          restoreFrom: (start) =>
            Mints.mintCall(mint, () =>
              w.batchRestore(300, 100, start, keysetId),
            ).pipe(
              Effect.flatMap((b) => {
                const proofs = toDomainProofs(b.proofs);
                const last = b.lastCounterWithSignature;
                return proofs
                  ? Effect.succeed({
                      proofs,
                      lastCounterWithSignature:
                        typeof last === "number" && Number.isFinite(last)
                          ? last
                          : null,
                    })
                  : Effect.fail(
                      Mints.mintRejected(
                        mint,
                        "mint returned malformed proofs from restore",
                      ),
                    );
              }),
            ),
          proofStates: (ps) => Core.checkProofStates(w, mint, ps),
          knownSecrets: (ps) => Core.knownSecretsOf(proofStore, ps),
          cursor: yield* Core.readStoredInteger(kv, restoreCursorKey(scope), 0),
          counter: yield* Core.readCounter(kv, scope),
        });
        if (scan.status === "unavailable") return null;
        const ins = yield* Core.insertProofs(
          ctx,
          Core.domainToNewProofs(
            scan.proofs,
            mint,
            Core.sat,
            "available",
            null,
          ),
          "restore",
        );
        if (scan.nextCursor !== null) {
          yield* advanceRestoreCursor(kv, scope, scan.nextCursor);
          yield* Core.advanceCounterTo(
            kv,
            inspector,
            scope,
            scan.nextCursor,
            "restore",
          );
        }
        return {
          proofIds: ins.map((p) => p.id),
          amount: Core.totalAmount(scan.proofs),
        };
      }),
    ).pipe(Effect.catch(() => Effect.succeed(null)));
  };
  const restoreAll = (
    draft: RestoreDraft,
    onProgress?: (p: RestoreProgress) => void,
  ) =>
    Effect.gen(function* () {
      const mints = [
        ...new Set(
          draft.mints ??
            (yield* Mints.collectKnownMints(kv, proofStore, operationStore)),
        ),
      ];
      const scannedMints: D.MintUrl[] = [];
      const unavailableMints: D.MintUrl[] = [];
      const proofIds: D.ProofId[] = [];
      let amount = 0;
      let prog: RestoreProgress = {
        phase: "preparing",
        completedKeysets: 0,
        totalKeysets: 0,
        totalMints: mints.length,
      };
      onProgress?.(prog);
      const plans = yield* Effect.forEach(mints, (mint) =>
        Effect.gen(function* () {
          const wallet = yield* instances.get(mint, Core.sat);
          const live = wallet.keyChain
            .getKeysets()
            .filter((k) => k.toMintKeyset().unit === Core.sat)
            .flatMap((k) => (isKsId(k.id) ? [k.id] : []));
          yield* Effect.forEach(
            live,
            (id) => kv.set(seenKeysetKey(mint, Core.sat, id), id),
            { discard: true },
          );
          const seen: D.KeysetId[] = [];
          for (const k of yield* kv.listKeys(seenPrefix(mint, Core.sat))) {
            const d = decKsId(yield* kv.get(k));
            if (d._tag === "Some") seen.push(d.value);
          }
          return { mint, wallet, keysetIds: [...new Set([...live, ...seen])] };
        }).pipe(
          Effect.catch(
            () => (unavailableMints.push(mint), Effect.succeed(null)),
          ),
        ),
      );
      prog = {
        ...prog,
        phase: "scanning",
        totalKeysets: plans.reduce((s, p) => s + (p?.keysetIds.length ?? 0), 0),
      };
      onProgress?.(prog);
      for (const plan of plans) {
        if (!plan) continue;
        let ok = true;
        for (const ksId of plan.keysetIds) {
          const sc = yield* restoreKeyset(plan.wallet, plan.mint, ksId);
          if (!sc) ok = false;
          else {
            proofIds.push(...sc.proofIds);
            amount += sc.amount;
          }
          onProgress?.(
            (prog = { ...prog, completedKeysets: prog.completedKeysets + 1 }),
          );
        }
        (ok ? scannedMints : unavailableMints).push(plan.mint);
      }
      return {
        proofIds,
        progress: prog,
        report: new RestoreReport({
          restoredAmount: D.NonNegativeAmount.make(amount),
          restoredProofs: proofIds.length,
          scannedMints,
          unavailableMints,
        }),
      };
    }).pipe(
      Core.inspectOperationWith(
        inspector,
        "restore.restore",
        { mints: draft.mints ?? null },
        (r) => r.report,
      ),
    );
  return {
    restore: (d: RestoreDraft, onProgress?: (p: RestoreProgress) => void) =>
      Effect.map(restoreAll(d, onProgress), (r) => r.report),
    restoreAndReclaim: (
      d: RestoreDraft,
      onProgress?: (p: RestoreProgress) => void,
    ) =>
      Effect.gen(function* () {
        const { report, proofIds, progress } = yield* restoreAll(d, onProgress);
        onProgress?.({ ...progress, phase: "refreshing" });
        return {
          restore: report,
          reclaim: yield* reclaimProofs(ctx, proofIds),
        };
      }),
    wipeSeedBoundState: Effect.forEach(
      SEED_PREFIXES,
      (p) =>
        Effect.flatMap(kv.listKeys(p), (ks) =>
          Effect.forEach(ks, (k) => kv.remove(k), { discard: true }),
        ),
      { discard: true },
    ).pipe(Core.inspectOperation(inspector, "restore.wipeSeedBoundState", {})),
  } as const;
});
/** NUT-09 deterministic proof recovery from the wallet seed. */
export class Restore extends Context.Service<Restore>()("linkshu/Restore", {
  make: makeRestore,
}) {
  static readonly layerWithoutDependencies = Layer.effect(this, this.make);
  static readonly layer = this.layerWithoutDependencies.pipe(
    Layer.provide(Mints.WalletInstances.layer),
  );
}
