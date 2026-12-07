import { Effect } from "effect";

const DEFAULT_SLICE_MS = 32;

const nextMacrotask: Effect.Effect<void> = Effect.callback<void>((resume) => {
  const timer = setTimeout(() => resume(Effect.void), 0);
  return Effect.sync(() => clearTimeout(timer));
});

/**
 * Returns an effect that yields one macrotask once work since the last yield
 * has exceeded `sliceMs` (default 32 ms), keeping frames and touch input
 * responsive on Hermes without slowing down fast bursts on V8/JSC.
 */
export const makeTimeSlicedYield = (
  sliceMs = DEFAULT_SLICE_MS,
): Effect.Effect<void> => {
  let busySince = performance.now();
  return Effect.suspend(() => {
    const now = performance.now();
    if (now - busySince < sliceMs) return Effect.void;
    return Effect.andThen(
      nextMacrotask,
      Effect.sync(() => {
        busySince = performance.now();
      }),
    );
  });
};
