import { Effect } from "effect";
import { getUnknownErrorMessage } from "../utils/unknown";

/**
 * How much is stored in one write: linksync patches up to 50 changed rows into
 * its cached table and reads the whole table again past that, and a shard
 * rotates only after a write, so its bytes stay small next to `SHARD_MAX_BYTES`.
 */
export const MAX_BATCH_ROWS = 50;
export const MAX_BATCH_BYTES = 64 * 1024;

/** `forNow`: nothing failed, but the effect is not stored for good yet. */
export type WriteOutcome =
  | { ok: true; forNow?: true }
  | { ok: false; error: string };

/** The outcome of handling that stores nothing, because nothing is left to store. */
export const NO_WRITE: Promise<WriteOutcome> = Promise.resolve({ ok: true });

/**
 * The outcome of handling whose effect is not stored yet, or depends on state
 * that may still change: the inbox delivers the event again on its next open.
 */
export const FOR_NOW: Promise<WriteOutcome> = Promise.resolve({
  ok: true,
  forNow: true,
});

const failed = (error: unknown): WriteOutcome => ({
  ok: false,
  error: getUnknownErrorMessage(error, "write failed"),
});

/** Runs a repository write; a failure comes back as text for a status line instead of a rejection. */
export const runWrite = (
  write: Effect.Effect<void, unknown>,
): Promise<WriteOutcome> =>
  Effect.runPromise(
    Effect.match(write, {
      onSuccess: (): WriteOutcome => ({ ok: true }),
      onFailure: failed,
    }),
  ).catch(failed);

/** Resolves once every write has finished, with the first failure, else the first for-now outcome. */
export const allWrites = (
  writes: ReadonlyArray<Promise<WriteOutcome>>,
): Promise<WriteOutcome> =>
  Promise.all(writes).then(
    (outcomes) =>
      outcomes.find((outcome) => !outcome.ok) ??
      outcomes.find((outcome) => outcome.ok && outcome.forNow) ?? { ok: true },
  );
