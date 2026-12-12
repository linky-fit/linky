import { Effect } from "effect";
import { CounterLockTimeout } from "../domain/errors";
import { DeterministicCounter } from "../domain/primitives";
import type {
  CurrencyUnit,
  KeysetId,
  MintUrl,
  OperationId,
} from "../domain/primitives";
import { CounterAdvanced } from "../inspector/events";
import type { InspectorService } from "../inspector/Inspector";
import type { KeyValueStoreService } from "../ports/KeyValueStore";
import type {
  OperationStoreService,
  StoredOperation,
} from "../ports/OperationStore";
import type { ProofStoreService } from "../ports/ProofStore";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import { blankOutputCount } from "../melt/internal/blankOutputs";
import { withKeyLease } from "./lease";
import type { KeyLeaseOptions } from "./lease";

/** One deterministic derivation tree (NUT-13): per mint, unit, and keyset. */
export interface CounterScope {
  readonly mint: MintUrl;
  readonly unit: CurrencyUnit;
  readonly keysetId: KeysetId;
}

export const DETERMINISTIC_COUNTER_KEY_PREFIX = "linkshu.detCounter.";
export const COUNTER_LOCK_KEY_PREFIX = "linkshu.detCounterLock.";

/** Key suffix identifying one derivation tree; shared with restore cursors. */
export const scopeSuffix = (scope: CounterScope): string =>
  [scope.mint, scope.unit, scope.keysetId].map(encodeURIComponent).join(".");

export const deterministicCounterKey = (scope: CounterScope): string =>
  DETERMINISTIC_COUNTER_KEY_PREFIX + scopeSuffix(scope);

/**
 * Cross-context mutual exclusion over one counter scope. Every read and
 * advance of a deterministic counter must happen inside it, or two contexts
 * derive the same outputs and collide at the mint.
 */
export const withCounterLock =
  (kv: KeyValueStoreService, scope: CounterScope, options?: KeyLeaseOptions) =>
  <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E | CounterLockTimeout, R> =>
    withKeyLease(
      kv,
      COUNTER_LOCK_KEY_PREFIX + scopeSuffix(scope),
      options,
    )(effect).pipe(
      Effect.catchTag(
        "LeaseLockTimeout",
        () =>
          new CounterLockTimeout({
            mint: scope.mint,
            unit: scope.unit,
            keysetId: scope.keysetId,
          }),
      ),
    );

/** Stored integer at `key`; absent, malformed, or below `floor` reads as `floor`. */
export const readStoredInteger = (
  kv: KeyValueStoreService,
  key: string,
  floor: number,
): Effect.Effect<number> =>
  Effect.map(kv.get(key), (raw) => {
    const value = Number(raw ?? Number.NaN);
    return Number.isFinite(value) && value > floor ? Math.floor(value) : floor;
  });

/**
 * Stored counter of the scope; absent or malformed values read as 1. Slot 0
 * is never used: cashu-ts treats a deterministic counter of 0 as "auto-assign
 * from the wallet's internal counter source", so only counters >= 1 are
 * honored as the explicit derivation slots this module tracks.
 */
export const readCounter = (
  kv: KeyValueStoreService,
  scope: CounterScope,
): Effect.Effect<number> =>
  readStoredInteger(kv, deterministicCounterKey(scope), 1);

/** Slots reserved by a mint quote and searched when its response was lost. */
export const QUOTE_OUTPUT_BLOCK = 64;
/** A deterministic send reserves this whole block before its change. */
export const SWAP_OUTPUT_BLOCK = 64;

interface CounterStores {
  readonly kv: KeyValueStoreService;
  readonly operationStore: OperationStoreService;
  readonly proofStore: ProofStoreService;
}

const inScope = (
  row: Pick<StoredOperation, keyof CounterScope>,
  scope: CounterScope,
) =>
  row.mint === scope.mint &&
  row.unit === scope.unit &&
  row.keysetId === scope.keysetId;

/**
 * For new reservations only, under the lease. Operations survive a seed
 * change, so a position must also derive a stored proof (even a spent one).
 * A receive records its start, not its length: let collision recovery find
 * the rest rather than guessing how many outputs the mint signed.
 */
export const nextCounter = (
  ctx: CounterStores,
  wallet: LoadedWallet,
  scope: CounterScope,
): Effect.Effect<number> =>
  Effect.gen(function* () {
    const local = yield* readCounter(ctx.kv, scope);
    if (wallet.secretAt === undefined) return local;
    const candidates: Array<{
      slot: number;
      next: number;
      operationId: OperationId | undefined;
    }> = [];
    const consider = (
      slot: number,
      next: number,
      operationId?: OperationId,
    ) => {
      if (slot > 0 && next > local && Number.isSafeInteger(next))
        candidates.push({ slot, next, operationId });
    };
    for (const op of yield* ctx.operationStore.loadAll) {
      if (!inScope(op, scope)) continue;
      if (
        (op.kind === "send" || op.kind === "envelope") &&
        op.counterAfterSwap !== undefined
      ) {
        consider(op.counterAfterSwap - 1, op.counterAfterSwap);
        // With no change, check the first proof handed out by this send.
        if (op.kind === "send")
          consider(
            op.counterAfterSwap - SWAP_OUTPUT_BLOCK,
            op.counterAfterSwap,
            op.id,
          );
      }
      const start = op.counter;
      if (start === null) continue;
      if (op.kind === "topup" || op.kind === "autoswap") {
        consider(start, start + QUOTE_OUTPUT_BLOCK);
      } else if (op.kind === "melt" && op.inputsTotal !== null) {
        const next = start + blankOutputCount(op.inputsTotal - op.amount);
        consider(start, next);
        // When no blank was signed, the funding swap may have made change.
        consider(start - 1, next);
        consider(start - SWAP_OUTPUT_BLOCK, next, op.id);
      } else if (op.kind === "receive" || op.kind === "send") {
        consider(start, start + 1);
      }
    }
    // Bound derivation work even with a long history from a different seed.
    const positions = candidates.sort((a, b) => b.next - a.next).slice(0, 8);
    const secretAt = wallet.secretAt;
    const hints = positions.flatMap(({ slot, next, operationId }) => {
      try {
        return [{ secret: secretAt(scope.keysetId, slot), next, operationId }];
      } catch {
        return [];
      }
    });
    if (hints.length === 0) return local;
    const proofs = yield* ctx.proofStore.findBySecrets(
      hints.map((hint) => hint.secret),
    );
    const verified = hints.find((hint) =>
      proofs.some(
        (proof) =>
          inScope(proof, scope) &&
          proof.secret === hint.secret &&
          (hint.operationId === undefined ||
            proof.operationId === hint.operationId),
      ),
    );
    return verified?.next ?? local;
  });

/**
 * Advances the stored counter to `target`, never backwards (a gap costs a
 * restore scan, a reuse costs a mint rejection loop). Caller must hold the
 * counter lock. Returns the counter now in effect.
 */
export const advanceCounterTo = (
  kv: KeyValueStoreService,
  inspector: InspectorService,
  scope: CounterScope,
  target: number,
  reason: "used" | "collision-recovery" | "restore",
): Effect.Effect<number> =>
  Effect.gen(function* () {
    const current = yield* readCounter(kv, scope);
    const next = Math.max(current, Math.floor(target));
    if (next > current) {
      yield* kv.set(deterministicCounterKey(scope), String(next));
      inspector.emit(
        () =>
          new CounterAdvanced(
            {
              mint: scope.mint,
              unit: scope.unit,
              keysetId: scope.keysetId,
              from: DeterministicCounter.make(current),
              to: DeterministicCounter.make(next),
              reason,
            },
            { disableChecks: true },
          ),
      );
    }
    return next;
  });
