import { Effect } from "effect";

const DEFAULT_SLICE_MS = 32;

const nextMacrotask = (hurry?: Promise<void>): Effect.Effect<void> =>
  Effect.callback<void>((resume) => {
    const timer = setTimeout(() => resume(Effect.void), 0);
    void hurry?.then(() => resume(Effect.void));
    return Effect.sync(() => clearTimeout(timer));
  });

/**
 * Returns an effect that yields one macrotask once work since the last yield
 * has exceeded `sliceMs` (default 32 ms), keeping frames and touch input
 * responsive on Hermes without slowing down fast bursts on V8/JSC. Once
 * `hurry` resolves it waits for no macrotask any more, for work that must
 * finish while the OS holds the app's timers back.
 */
export const makeTimeSlicedYield = (
  sliceMs = DEFAULT_SLICE_MS,
  hurry?: Promise<void>,
): Effect.Effect<void> => {
  let busySince = performance.now();
  return Effect.suspend(() => {
    const now = performance.now();
    if (now - busySince < sliceMs) return Effect.void;
    return Effect.andThen(
      nextMacrotask(hurry),
      Effect.sync(() => {
        busySince = performance.now();
      }),
    );
  });
};
