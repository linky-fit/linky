import { Effect } from "effect";
import type { MintRejected, MintUnreachable } from "../../domain/errors";
import { unspentProofs } from "../../internal/proofStates";
import type { ProofStateEntry } from "../../internal/proofStates";
import type { Proof } from "../../token/domain";

/**
 * NUT-09 scan of one keyset's derivation tree. Kept free of services so the
 * scan strategy itself stays testable: the mint calls and the store lookup
 * arrive as effects.
 */

/** Counter positions scanned behind the cursor/counter high water. */
const RESTORE_RESCAN_WINDOW = 4000;
/** Consecutive empty positions tolerated before a scan gives up. */
export const RESTORE_GAP_LIMIT = 300;
/** Positions per restore request; cashu-ts issues one request per batch. */
export const RESTORE_BATCH_SIZE = 100;

export interface RestoreBatch {
  readonly proofs: ReadonlyArray<Proof>;
  /** Absolute position of the last slot the mint had signed; null for none. */
  readonly lastCounterWithSignature: number | null;
}

type MintFailure = MintUnreachable | MintRejected;

export interface KeysetScanInput {
  readonly restoreFrom: (
    start: number,
  ) => Effect.Effect<RestoreBatch, MintFailure>;
  readonly proofStates: (
    proofs: ReadonlyArray<Proof>,
  ) => Effect.Effect<ReadonlyArray<ProofStateEntry>, MintFailure>;
  /** Which of the secrets are already stored; restoring them again would duplicate rows. */
  readonly knownSecrets: (
    proofs: ReadonlyArray<Proof>,
  ) => Effect.Effect<ReadonlySet<string>>;
  readonly cursor: number;
  readonly counter: number;
}

export interface KeysetScan {
  /** Where the next scan may resume; null when nothing was signed. */
  readonly nextCursor: number | null;
  readonly proofs: ReadonlyArray<Proof>;
}

const nextCursorFrom = (
  ...positions: ReadonlyArray<number | null>
): number | null => {
  const last = Math.max(
    -1,
    ...positions.map((position) => position ?? -1).filter(Number.isFinite),
  );
  return last >= 0 ? last + 1 : null;
};

/**
 * Restored proofs worth persisting: not already stored, and confirmed unspent
 * by the mint. A failed state check fails the scan — an unconfirmed proof
 * would show up as balance the wallet cannot spend.
 */
const spendableProofs = (
  input: KeysetScanInput,
  restored: ReadonlyArray<Proof>,
): Effect.Effect<ReadonlyArray<Proof>, MintFailure> =>
  Effect.flatMap(input.knownSecrets(restored), (known) => {
    const fresh = restored.filter((proof) => !known.has(proof.secret));
    return fresh.length === 0
      ? Effect.succeed([])
      : Effect.map(input.proofStates(fresh), (states) =>
          unspentProofs(fresh, states),
        );
  });

/**
 * Restores from `start` on, across gaps longer than the scan tolerates while
 * the wallet is known to have derived positions past them.
 */
const restorePastGaps = (
  input: KeysetScanInput,
  start: number,
  highWater: number,
): Effect.Effect<RestoreBatch, MintFailure> =>
  Effect.gen(function* () {
    const proofs: Proof[] = [];
    let last: number | null = null;
    let next = start;
    do {
      const batch = yield* input.restoreFrom(next);
      proofs.push(...batch.proofs);
      last = batch.lastCounterWithSignature ?? last;
      const signedUpTo = batch.lastCounterWithSignature ?? next - 1;
      next = Math.max(next, signedUpTo + 1) + RESTORE_GAP_LIMIT;
    } while (next < highWater);
    return { proofs, lastCounterWithSignature: last };
  });

/**
 * Scans a window behind the high water first — that is where a crashed
 * operation leaves signatures the store never saw — and only falls back to
 * the full tree when the window comes up empty, which is the fresh-storage
 * case a seed-only recovery starts from.
 */
export const scanKeyset = (
  input: KeysetScanInput,
): Effect.Effect<KeysetScan, MintFailure> =>
  Effect.gen(function* () {
    const highWater = Math.max(input.cursor, input.counter);
    const start = Math.max(0, highWater - RESTORE_RESCAN_WINDOW);
    const windowed = yield* restorePastGaps(input, start, highWater);

    let nextCursor = nextCursorFrom(windowed.lastCounterWithSignature);
    let proofs = yield* spendableProofs(input, windowed.proofs);

    if (proofs.length === 0 && start > 0) {
      const deep = yield* restorePastGaps(input, 0, highWater);
      nextCursor = nextCursorFrom(
        windowed.lastCounterWithSignature,
        deep.lastCounterWithSignature,
      );
      proofs = yield* spendableProofs(input, deep.proofs);
    }

    return { nextCursor, proofs };
  });
