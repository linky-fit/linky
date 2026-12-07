import { Effect } from "effect";
import type { KeysetId } from "../domain/primitives";
import type { InspectorService } from "../inspector/Inspector";
import type { LoadedWallet } from "../mint/internal/WalletInstances";
import type { KeyValueStoreService } from "../ports/KeyValueStore";
import { advanceCounterTo } from "./counters";
import type { CounterScope } from "./counters";
import {
  isDuplicateOutputsError,
  isOutputsAlreadySignedError,
} from "./outputCollisions";

/** NUT-09 window scanned to find the last signed slot past a collision. */
const COLLISION_RESTORE_WINDOW = 100;
/**
 * Maximum windows scanned in one collision recovery when the counter lags far
 * behind another device (e.g. hundreds of slots); stops once a full swap-block
 * gap (64 slots) at the tail of a window is empty.
 */
const MAX_COLLISION_PROBE_WINDOWS = 20;
const SWAP_GAP_CLEARANCE = 64;

const yieldToEventLoop: Effect.Effect<void> = Effect.callback<void>(
  (resume) => {
    const timer = setTimeout(() => resume(Effect.void), 0);
    return Effect.sync(() => clearTimeout(timer));
  },
);

export interface CollisionRecoveryContext {
  readonly kv: KeyValueStoreService;
  readonly inspector: InspectorService;
  readonly wallet: Pick<LoadedWallet, "restore" | "probeLastSignedCounter">;
  readonly scope: CounterScope;
  /**
   * Blind advance when restore cannot locate the collision: the full counter
   * range the failed attempt may have burned (one output block per block the
   * operation derives).
   */
  readonly fallbackBump: number;
}

const probeLastSignedCounter = (
  wallet: Pick<LoadedWallet, "restore" | "probeLastSignedCounter">,
  start: number,
  keysetId: KeysetId,
): Effect.Effect<number | null> => {
  const probeWindow = wallet.probeLastSignedCounter;
  if (probeWindow !== undefined) {
    return Effect.gen(function* () {
      let cursor = start;
      let lastSigned: number | null = null;
      for (let step = 0; step < MAX_COLLISION_PROBE_WINDOWS; step += 1) {
        const found = yield* Effect.tryPromise(() =>
          probeWindow(cursor, COLLISION_RESTORE_WINDOW, keysetId),
        ).pipe(Effect.orElseSucceed(() => null));
        if (found === null) break;
        lastSigned = found;
        const tailEmpty = cursor + COLLISION_RESTORE_WINDOW - 1 - found;
        if (tailEmpty >= SWAP_GAP_CLEARANCE) break;
        cursor = found + 1;
        yield* yieldToEventLoop;
      }
      return lastSigned;
    });
  }
  return Effect.tryPromise(() =>
    wallet.restore(start, COLLISION_RESTORE_WINDOW, { keysetId }),
  ).pipe(
    Effect.map(({ lastCounterWithSignature }) =>
      typeof lastCounterWithSignature === "number" &&
      Number.isFinite(lastCounterWithSignature)
        ? lastCounterWithSignature
        : null,
    ),
    Effect.orElseSucceed(() => null),
  );
};

/**
 * Moves the counter past a recoverable output collision: for `outputs
 * already signed` and CDK `duplicate outputs` failures a NUT-09 probe locates the last signed
 * slot; otherwise (or when the probe fails) the counter jumps `fallbackBump`
 * ahead. Caller must hold the counter lock. Returns the counter now in
 * effect.
 */
export const recoverFromCollision = (
  ctx: CollisionRecoveryContext,
  counter: number,
  raw: unknown,
): Effect.Effect<number> =>
  Effect.gen(function* () {
    const lastSigned =
      isOutputsAlreadySignedError(raw) || isDuplicateOutputsError(raw)
        ? yield* probeLastSignedCounter(ctx.wallet, counter, ctx.scope.keysetId)
        : null;
    const target =
      lastSigned === null ? counter + ctx.fallbackBump : lastSigned + 1;
    return yield* advanceCounterTo(
      ctx.kv,
      ctx.inspector,
      ctx.scope,
      target,
      "collision-recovery",
    );
  });
